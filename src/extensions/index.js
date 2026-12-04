'use strict';

/**
 * Extensions module for PopCorn Browser (main process).
 *
 * Stack (verified against npm on 2026-11-20 — see DEPS.md):
 *  - `electron-chrome-extensions@4.10.0` — Chrome extension API support for
 *    Electron (tabs, popups/browser actions, background pages/service
 *    workers, context menus). Actively maintained; the reference
 *    electron-browser-shell runs it on Electron 44.x.
 *  - `electron-chrome-web-store@0.13.0` — one-click install from the Chrome
 *    Web Store plus programmatic install/update/uninstall. Store extensions
 *    are kept under `<userData>/Extensions/<id>/<version>_0/`.
 *
 * Enable/disable: Electron has no extension enable/disable API, and neither
 * does electron-chrome-extensions. Disabling is therefore implemented
 * honestly as unload + remember: `disableExtension` removes the extension
 * from the session and records its on-disk path in the persisted state;
 * `enableExtension` loads it again from that path. Disabled extensions are
 * also passed as `denylist` to `installChromeWebStore` so a relaunch does
 * not silently re-enable them. Unpacked extensions are remembered by path
 * so they reload on the next launch (Electron does not persist unpacked
 * extensions itself).
 *
 * Persistence: `{ storeGet, storeSet }` (same store interface as the
 * adblock module — see `src/adblock/index.js`). State lives under the store
 * key `extensionsState`:
 *   { disabled: [{ id, path, name, version, source }],
 *     unpacked: [{ id, path }] }
 * `source` is 'webstore' or 'unpacked'. Without a store, disable/unpacked
 * memory lasts only for the session.
 *
 * Isolated contexts: extensions run in isolated contexts — Electron's
 * default. Content scripts execute in isolated worlds, extension pages run
 * with `contextIsolation: true`, and extension code never shares a JS
 * context with page code or with the browser UI.
 *
 * Main must also wire tabs: call the exported `addTab(webContents, window)`
 * for every tab (the tab's guest webContents, via
 * `webContents.fromId(webview.getWebContentsId())`), `selectTab` when the
 * active tab changes and `removeTab` when a tab closes, so `chrome.tabs`
 * works inside extensions. The tab/window callbacks (`onCreateTab` etc.)
 * are passed through to `ElectronChromeExtensions` when main provides them;
 * without them, `chrome.tabs.create` / `chrome.windows.create` from an
 * extension have nowhere to create the tab/window and do nothing.
 */

const fs = require('fs');
const path = require('path');

const { app, dialog } = require('electron');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const {
  installChromeWebStore,
  uninstallExtension,
} = require('electron-chrome-web-store');

const CHROME_WEB_STORE_URL = 'https://chromewebstore.google.com/';
const STORE_KEY = 'extensionsState';

const state = {
  initialized: false,
  session: null,
  extensions: null, // ElectronChromeExtensions instance
  extensionsPath: null,
  storeGet: null,
  storeSet: null,
  disabled: [], // [{ id, path, name, version, source }]
  unpacked: [], // [{ id, path }]
};

function _defaultExtensionsPath() {
  return path.join(app.getPath('userData'), 'Extensions');
}

async function _loadState() {
  state.disabled = [];
  state.unpacked = [];
  if (typeof state.storeGet !== 'function') {
    return;
  }
  try {
    const saved = await state.storeGet(STORE_KEY);
    if (saved && Array.isArray(saved.disabled)) {
      state.disabled = saved.disabled.filter((e) => e && e.id && e.path);
    }
    if (saved && Array.isArray(saved.unpacked)) {
      state.unpacked = saved.unpacked.filter((e) => e && e.id && e.path);
    }
  } catch (err) {
    console.error('Extensions: could not load persisted state:', err);
  }
}

async function _saveState() {
  if (typeof state.storeSet !== 'function') {
    return;
  }
  try {
    await state.storeSet(STORE_KEY, {
      disabled: state.disabled,
      unpacked: state.unpacked,
    });
  } catch (err) {
    console.error('Extensions: could not persist state:', err);
  }
}

function _isDisabled(id) {
  return state.disabled.some((entry) => entry.id === id);
}

function _manifestPermissions(manifest) {
  const permissions = [];
  if (manifest) {
    if (Array.isArray(manifest.permissions)) {
      permissions.push(...manifest.permissions);
    }
    if (Array.isArray(manifest.host_permissions)) {
      permissions.push(...manifest.host_permissions);
    }
    if (Array.isArray(manifest.optional_permissions)) {
      permissions.push(...manifest.optional_permissions.map((p) => 'optional: ' + p));
    }
  }
  return [...new Set(permissions.map((p) => String(p)))];
}

function _manifestIcons(extension) {
  const icons = {};
  const manifestIcons = extension.manifest && extension.manifest.icons;
  if (manifestIcons && typeof manifestIcons === 'object') {
    for (const [size, iconPath] of Object.entries(manifestIcons)) {
      icons[size] = 'chrome-extension://' + extension.id + '/' + String(iconPath).replace(/^\//, '');
    }
  }
  return icons;
}

function _publicExtension(extension, enabled) {
  return {
    id: extension.id,
    name: extension.name || (extension.manifest && extension.manifest.name) || extension.id,
    version: extension.version || (extension.manifest && extension.manifest.version) || '',
    enabled: Boolean(enabled),
    permissions: _manifestPermissions(extension.manifest),
    icons: _manifestIcons(extension),
  };
}

/**
 * Initialise extension support in `session`.
 *
 * @param {Electron.Session} session The session extensions live in (the app
 *   uses `session.fromPartition('persist:main')`).
 * @param {object} [options]
 * @param {function} [options.storeGet] `async (key) => value` (app store).
 * @param {function} [options.storeSet] `async (key, value) => void`.
 * @param {string} [options.extensionsPath] Where Web Store extensions are
 *   installed. Defaults to `<userData>/Extensions`.
 * @param {function} [options.onCreateTab] `(details) => [webContents, window]`
 *   — called when an extension invokes `chrome.tabs.create`.
 * @param {function} [options.onSelectTab] `(webContents, window) => void` —
 *   called when an extension activates a tab.
 * @param {function} [options.onRemoveTab] `(webContents, window) => void` —
 *   called when an extension closes a tab.
 * @param {function} [options.onCreateWindow] `(details) => window` — called
 *   when an extension invokes `chrome.windows.create`.
 * @param {function} [options.onRemoveWindow] `(window) => void`.
 * @param {boolean} [options.autoUpdate] Auto-update Web Store extensions on
 *   launch. Defaults to false (no surprise network traffic).
 * @returns {Promise<{extensions: ElectronChromeExtensions}>}
 */
async function initExtensions(session, options) {
  if (!session) {
    throw new Error('initExtensions: a session is required.');
  }
  if (state.initialized && state.session === session) {
    return { extensions: state.extensions };
  }
  const opts = options || {};
  state.session = session;
  state.storeGet = typeof opts.storeGet === 'function' ? opts.storeGet : null;
  state.storeSet = typeof opts.storeSet === 'function' ? opts.storeSet : null;
  state.extensionsPath = opts.extensionsPath || _defaultExtensionsPath();

  await _loadState();

  const chromeOptions = { session };
  if (typeof opts.onCreateTab === 'function') {
    chromeOptions.createTab = opts.onCreateTab;
  }
  if (typeof opts.onSelectTab === 'function') {
    chromeOptions.selectTab = opts.onSelectTab;
  }
  if (typeof opts.onRemoveTab === 'function') {
    chromeOptions.removeTab = opts.onRemoveTab;
  }
  if (typeof opts.onCreateWindow === 'function') {
    chromeOptions.createWindow = opts.onCreateWindow;
  }
  if (typeof opts.onRemoveWindow === 'function') {
    chromeOptions.removeWindow = opts.onRemoveWindow;
  }
  state.extensions = new ElectronChromeExtensions(chromeOptions);

  // Required for <browser-action-list> extension icons (crx:// protocol).
  try {
    ElectronChromeExtensions.handleCRXProtocol(session);
  } catch (err) {
    console.error('Extensions: handleCRXProtocol failed:', err);
  }

  // Enables one-click install from the Chrome Web Store in this session and
  // loads previously installed Web Store extensions — except the ones the
  // user disabled, which are denylisted so they stay off after a relaunch.
  await installChromeWebStore({
    session,
    extensionsPath: state.extensionsPath,
    denylist: state.disabled.map((entry) => entry.id),
    autoUpdate: opts.autoUpdate === true,
  });

  // Reload unpacked extensions remembered from earlier launches.
  for (const entry of [...state.unpacked]) {
    if (_isDisabled(entry.id)) {
      continue;
    }
    try {
      if (!fs.existsSync(entry.path)) {
        console.warn('Extensions: unpacked path no longer exists, forgetting:', entry.path);
        state.unpacked = state.unpacked.filter((e) => e.id !== entry.id);
        continue;
      }
      await session.loadExtension(entry.path);
    } catch (err) {
      console.error('Extensions: could not reload unpacked extension:', entry.path, err);
    }
  }
  await _saveState();

  state.initialized = true;
  return { extensions: state.extensions };
}

function _requireInit() {
  if (!state.initialized || !state.session) {
    throw new Error('Extensions are not initialised — call initExtensions(session) first.');
  }
}

/**
 * List installed extensions, including disabled ones (which Electron does
 * not report via `getAllExtensions`, so they are merged from the persisted
 * disabled registry).
 * @returns {Array<{id, name, version, enabled, permissions, icons}>}
 */
function listExtensions() {
  _requireInit();
  const loaded = state.session.getAllExtensions();
  const result = loaded.map((ext) => _publicExtension(ext, !_isDisabled(ext.id)));
  const loadedIds = new Set(loaded.map((ext) => ext.id));
  for (const entry of state.disabled) {
    if (loadedIds.has(entry.id)) {
      continue;
    }
    result.push({
      id: entry.id,
      name: entry.name || entry.id,
      version: entry.version || '',
      enabled: false,
      permissions: [],
      icons: {},
    });
  }
  result.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return result;
}

/**
 * Enable a disabled extension by loading it again from its recorded path.
 * @returns {Promise<boolean>} true when the extension is now enabled.
 */
async function enableExtension(id) {
  _requireInit();
  const entry = state.disabled.find((e) => e.id === id);
  if (!entry) {
    // Already enabled (loaded) or unknown id.
    return Boolean(state.session.getExtension(id));
  }
  if (!fs.existsSync(entry.path)) {
    throw new Error(
      'Cannot enable extension ' + id + ': its folder no longer exists at ' + entry.path,
    );
  }
  await state.session.loadExtension(entry.path);
  state.disabled = state.disabled.filter((e) => e.id !== id);
  await _saveState();
  return true;
}

/**
 * Disable an extension: unload it from the session and remember its path so
 * it can be re-enabled later. The extension's files are NOT deleted.
 * @returns {Promise<boolean>} true when the extension is now disabled.
 */
async function disableExtension(id) {
  _requireInit();
  if (_isDisabled(id)) {
    return true;
  }
  const extension = state.session.getExtension(id);
  if (!extension) {
    throw new Error('Cannot disable unknown extension: ' + id);
  }
  const entry = {
    id: extension.id,
    path: extension.path,
    name: extension.name || '',
    version: extension.version || '',
    source:
      extension.path && extension.path.startsWith(state.extensionsPath) ? 'webstore' : 'unpacked',
  };
  state.session.removeExtension(id);
  state.disabled.push(entry);
  await _saveState();
  return true;
}

/**
 * Remove an extension entirely. Web Store extensions are uninstalled
 * (their files under `<userData>/Extensions` are deleted via
 * `electron-chrome-web-store`); unpacked extensions are only unloaded and
 * forgotten — the user's source folder is never deleted.
 * @returns {Promise<boolean>}
 */
async function removeExtension(id) {
  _requireInit();
  const disabledEntry = state.disabled.find((e) => e.id === id);
  const loaded = state.session.getExtension(id);
  const extPath = (loaded && loaded.path) || (disabledEntry && disabledEntry.path) || '';
  const isWebStore = extPath.startsWith(state.extensionsPath);

  if (loaded) {
    state.session.removeExtension(id);
  }
  state.disabled = state.disabled.filter((e) => e.id !== id);
  state.unpacked = state.unpacked.filter((e) => e.id !== id);
  await _saveState();

  if (isWebStore) {
    await uninstallExtension(id, {
      session: state.session,
      extensionsPath: state.extensionsPath,
    });
  }
  return true;
}

/**
 * Open a folder dialog and load an unpacked extension from the chosen
 * folder. The folder is remembered so the extension reloads next launch.
 * @returns {Promise<{id, name, version} | null>} null when the user cancels.
 */
async function loadUnpacked() {
  _requireInit();
  const result = await dialog.showOpenDialog({
    title: 'Load unpacked extension',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  const dirPath = result.filePaths[0];
  const extension = await state.session.loadExtension(dirPath);
  state.unpacked = state.unpacked.filter((e) => e.id !== extension.id);
  state.unpacked.push({ id: extension.id, path: dirPath });
  // A freshly loaded unpacked extension is enabled, even if an old disabled
  // record for the same id existed.
  state.disabled = state.disabled.filter((e) => e.id !== extension.id);
  await _saveState();
  return {
    id: extension.id,
    name: extension.name || extension.id,
    version: extension.version || '',
  };
}

/**
 * The Chrome Web Store URL the renderer should open in a tab. Installing
 * from that page works because `initExtensions` called
 * `installChromeWebStore` for the session, which hooks the store's install
 * button. No Google sign-in is required.
 * @returns {string}
 */
function openStore() {
  return CHROME_WEB_STORE_URL;
}

/** Tab bookkeeping for `chrome.tabs` — main calls these as tabs change. */
function addTab(tab, window) {
  _requireInit();
  state.extensions.addTab(tab, window);
}

function removeTab(tab) {
  _requireInit();
  state.extensions.removeTab(tab);
}

function selectTab(tab) {
  _requireInit();
  state.extensions.selectTab(tab);
}

/**
 * Wire the renderer's extension IPC. Main calls this once, passing the real
 * `ipcMain`, after `initExtensions`.
 *
 * Channels (renderer calls them via `window.lb.ext.*`):
 *  - `lb.ext.list()` -> [{ id, name, version, enabled, permissions, icons }]
 *  - `lb.ext.enable(id)` / `lb.ext.disable(id)` / `lb.ext.remove(id)` -> boolean
 *  - `lb.ext.loadUnpacked()` -> { id, name, version } | null
 *  - `lb.ext.openStore()` -> Chrome Web Store URL string
 */
function registerIpc(ipcMain) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new Error('registerIpc: ipcMain with .handle() is required.');
  }
  ipcMain.handle('lb.ext.list', () => listExtensions());
  ipcMain.handle('lb.ext.enable', async (_event, id) => enableExtension(id));
  ipcMain.handle('lb.ext.disable', async (_event, id) => disableExtension(id));
  ipcMain.handle('lb.ext.remove', async (_event, id) => removeExtension(id));
  ipcMain.handle('lb.ext.loadUnpacked', async () => loadUnpacked());
  ipcMain.handle('lb.ext.openStore', () => openStore());
}

module.exports = {
  initExtensions,
  listExtensions,
  enableExtension,
  disableExtension,
  removeExtension,
  loadUnpacked,
  openStore,
  addTab,
  removeTab,
  selectTab,
  registerIpc,
  CHROME_WEB_STORE_URL,
};
