'use strict';

/**
 * Adblock module for PopCorn Browser (main process).
 *
 * Engine: @ghostery/adblocker-electron (maintained successor of
 * @cliqz/adblocker-electron — see DEPS.md). The prebuilt ads+tracking asset
 * covers EasyList + EasyPrivacy + uBlock-style filters.
 *
 * Counting: the library exposes no "blocked request" callback, and Electron
 * allows only ONE `webRequest.onBeforeRequest` listener per session, so this
 * module does NOT call `blocker.enableBlockingInSession()`. Instead it wires
 * the blocker's own public handlers itself — the same handlers
 * `enableBlockingInSession` would register — but with a counting
 * `onBeforeRequest` wrapper that calls `blocker.match()` with exactly the
 * same semantics as the library's internal handler (main-frame passthrough,
 * redirect support, cancel on match). Cosmetic filtering and the CSP header
 * handling are the library's own code, unchanged. See MODULE.md.
 *
 * Store interface: pass `{ storeGet, storeSet }` to `initAdblock`. They must
 * behave like the app store in `src/main/store.js` (core agent):
 *   - `storeGet('settings')` -> settings object (or null/undefined)
 *   - `storeSet('settings', settings)` -> persists it
 *   Both may be sync or async (they are always awaited). The whitelist lives
 *   at `settings.adblockWhitelist` (array of hostnames), per ARCHITECTURE.md.
 *   Without a store the whitelist is kept in memory only and lost on restart.
 *
 * Notifications: on every blocked request the module calls
 * `options.notify({ tabId, blocked, trackers })` when provided; otherwise it
 * broadcasts `lb:adblock-update` to every BrowserWindow (the renderer
 * preload listens for it as `window.lb` event `lb:adblock-update`). Main
 * should pass a `notify` that sends to the main window's webContents.
 */

const path = require('path');

const { app, BrowserWindow } = require('electron');
const { fromElectronDetails } = require('@ghostery/adblocker-electron');
const {
  createEngine,
  hostFromUrl,
  hostMatches,
  isTrackerRequest,
} = require('./filters');

// Cosmetic-filter preload shipped with the adblocker package. Resolved the
// same way the library itself resolves it (see its `preload_path.js`).
function getAdblockPreloadPath() {
  return path.resolve(require.resolve('@ghostery/adblocker-electron-preload'));
}

const state = {
  initialized: false,
  session: null,
  blocker: null,
  enabled: true,
  whitelist: new Set(),
  counts: new Map(), // webContentsId (number) -> { blocked, trackers }
  notify: null,
  storeGet: null,
  storeSet: null,
  preloadScriptId: null,
  preloadsFallback: false,
  ipcHandlersRegistered: false,
  extraListsApplied: [],
  extraListErrors: [],
};

function _countFor(tabId) {
  let entry = state.counts.get(tabId);
  if (!entry) {
    entry = { blocked: 0, trackers: 0 };
    state.counts.set(tabId, entry);
  }
  return entry;
}

function _pruneCountsIfNeeded() {
  if (state.counts.size <= 500) {
    return;
  }
  const { webContents } = require('electron');
  for (const tabId of state.counts.keys()) {
    try {
      if (!webContents.fromId(tabId) || webContents.fromId(tabId).isDestroyed()) {
        state.counts.delete(tabId);
      }
    } catch (_err) {
      state.counts.delete(tabId);
    }
  }
}

function _emitUpdate(tabId) {
  const entry = state.counts.get(tabId) || { blocked: 0, trackers: 0 };
  const payload = { tabId, blocked: entry.blocked, trackers: entry.trackers };
  if (typeof state.notify === 'function') {
    try {
      state.notify(payload);
    } catch (err) {
      console.error('Adblock: notify failed:', err);
    }
    return;
  }
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
        win.webContents.send('lb:adblock-update', payload);
      }
    } catch (_err) {
      // Window went away; ignore.
    }
  }
}

/**
 * The request handler. Mirrors `ElectronBlocker.onBeforeRequest` exactly
 * (main-frame passthrough, redirect, cancel on match) and additionally:
 *  - resets the tab's counters on a top-level navigation,
 *  - skips blocking entirely for whitelisted page hosts,
 *  - counts blocked requests per webContentsId, splitting out third-party
 *    blocks as `trackers` (heuristic — see filters.isTrackerRequest).
 */
function _onBeforeRequest(details, callback) {
  const tabId = details.webContentsId;
  try {
    const request = fromElectronDetails(details);
    if (request.isMainFrame()) {
      // New top-level navigation: fresh badge for this tab.
      if (typeof tabId === 'number') {
        state.counts.set(tabId, { blocked: 0, trackers: 0 });
      }
      callback({});
      return;
    }
    if (!state.enabled) {
      callback({});
      return;
    }
    if (request.sourceHostname && _isWhitelistedHost(request.sourceHostname)) {
      callback({});
      return;
    }
    if (state.blocker.config.guessRequestTypeFromUrl === true && request.type === 'other') {
      request.guessTypeOfRequest();
    }
    const { redirect, match } = state.blocker.match(request);
    if (redirect) {
      callback({ redirectURL: redirect.dataUrl });
      return;
    }
    if (match) {
      if (typeof tabId === 'number') {
        const entry = _countFor(tabId);
        entry.blocked += 1;
        if (isTrackerRequest(request)) {
          entry.trackers += 1;
        }
        _pruneCountsIfNeeded();
        _emitUpdate(tabId);
      }
      callback({ cancel: true });
      return;
    }
    callback({});
  } catch (err) {
    // Never break page loading because the blocker threw: allow the request.
    console.error('Adblock: blocking check failed, allowing request:', err);
    callback({});
  }
}

function _registerBlocking() {
  const session = state.session;
  const blocker = state.blocker;
  // Cosmetic filters: the library's own preload script, registered on the
  // session (Electron >= 35 `registerPreloadScript`, older fallback below).
  if (blocker.config.loadCosmeticFilters === true) {
    try {
      const preloadPath = getAdblockPreloadPath();
      if (typeof session.registerPreloadScript === 'function') {
        state.preloadScriptId = session.registerPreloadScript({
          type: 'frame',
          filePath: preloadPath,
        });
      } else {
        const existing = typeof session.getPreloads === 'function' ? session.getPreloads() : [];
        if (!existing.includes(preloadPath)) {
          session.setPreloads([...existing, preloadPath]);
        }
        state.preloadsFallback = true;
      }
    } catch (err) {
      console.error('Adblock: could not register cosmetic-filter preload:', err);
    }
    const { ipcMain } = require('electron');
    if (!state.ipcHandlersRegistered) {
      ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (event, url, msg) =>
        blocker.onInjectCosmeticFilters(event, url, msg),
      );
      ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', (event) =>
        blocker.onIsMutationObserverEnabled(event),
      );
      state.ipcHandlersRegistered = true;
    }
  }
  // Network filtering: CSP headers via the library, requests via our wrapper.
  if (blocker.config.loadNetworkFilters === true) {
    session.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, blocker.onHeadersReceived);
    session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, _onBeforeRequest);
  }
}

function _unregisterBlocking() {
  const session = state.session;
  if (!session) {
    return;
  }
  try {
    session.webRequest.onHeadersReceived(null);
  } catch (_err) {
    // Listener was never registered.
  }
  try {
    session.webRequest.onBeforeRequest(null);
  } catch (_err) {
    // Listener was never registered.
  }
  if (state.preloadScriptId !== null) {
    try {
      session.unregisterPreloadScript(state.preloadScriptId);
    } catch (_err) {
      // Already unregistered.
    }
    state.preloadScriptId = null;
  } else if (state.preloadsFallback) {
    try {
      const preloadPath = getAdblockPreloadPath();
      const existing = typeof session.getPreloads === 'function' ? session.getPreloads() : [];
      session.setPreloads(existing.filter((p) => p !== preloadPath));
    } catch (_err) {
      // Ignore.
    }
    state.preloadsFallback = false;
  }
  if (state.ipcHandlersRegistered) {
    try {
      const { ipcMain } = require('electron');
      ipcMain.removeHandler('@ghostery/adblocker/inject-cosmetic-filters');
      ipcMain.removeHandler('@ghostery/adblocker/is-mutation-observer-enabled');
    } catch (_err) {
      // Ignore.
    }
    state.ipcHandlersRegistered = false;
  }
}

async function _loadWhitelist() {
  state.whitelist = new Set();
  if (typeof state.storeGet !== 'function') {
    return;
  }
  try {
    const settings = await state.storeGet('settings');
    const list = settings && Array.isArray(settings.adblockWhitelist)
      ? settings.adblockWhitelist
      : [];
    for (const host of list) {
      if (typeof host === 'string' && host.trim()) {
        state.whitelist.add(host.trim().toLowerCase());
      }
    }
  } catch (err) {
    console.error('Adblock: could not load whitelist from store:', err);
  }
}

async function _saveWhitelist() {
  if (typeof state.storeSet !== 'function') {
    return;
  }
  try {
    const settings = (await state.storeGet('settings')) || {};
    await state.storeSet('settings', {
      ...settings,
      adblockWhitelist: [...state.whitelist].sort(),
    });
  } catch (err) {
    console.error('Adblock: could not save whitelist to store:', err);
  }
}

function _normalizeHost(hostOrUrl) {
  if (!hostOrUrl || typeof hostOrUrl !== 'string') {
    return '';
  }
  const trimmed = hostOrUrl.trim();
  if (!trimmed) {
    return '';
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    return hostFromUrl(trimmed);
  }
  return trimmed.toLowerCase().replace(/:\d+$/, '').replace(/\/.*$/, '').replace(/\.$/, '');
}

function _isWhitelistedHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h) {
    return false;
  }
  for (const entry of state.whitelist) {
    if (hostMatches(h, entry)) {
      return true;
    }
  }
  return false;
}

/**
 * Initialise adblocking in `session`.
 *
 * @param {Electron.Session} session The session to block in (the app uses
 *   `session.fromPartition('persist:main')`).
 * @param {object} [options]
 * @param {function} [options.storeGet] `async (key) => value` — the app store
 *   getter (see module header). Used for `settings.adblockWhitelist`.
 * @param {function} [options.storeSet] `async (key, value) => void` — the app
 *   store setter.
 * @param {function} [options.fetchImpl] Fetch implementation for downloading
 *   the prebuilt filter asset on a cold start. Defaults to global fetch.
 * @param {string} [options.cachePath] Path of the serialized-engine disk
 *   cache. Defaults to `<userData>/adblock-engine.bin`. Pass `null` to
 *   disable the disk cache (prebuilt asset is fetched on every launch).
 * @param {Array} [options.extraLists] Extra filter lists to merge (see
 *   filters.EXTRA_LISTS). Defaults to [].
 * @param {boolean} [options.enabled] Start with blocking enabled.
 *   Defaults to true (also honours `settings.adblockEnabled` when a store
 *   is provided and the option is not given).
 * @param {function} [options.notify] `({tabId, blocked, trackers}) => void`,
 *   called on every blocked request. Defaults to broadcasting
 *   `lb:adblock-update` to all BrowserWindows.
 * @returns {Promise<{blocker: ElectronBlocker, extraListsApplied: string[],
 *   extraListErrors: Array}>}
 */
async function initAdblock(session, options) {
  if (!session) {
    throw new Error('initAdblock: a session is required.');
  }
  if (state.initialized && state.session === session) {
    return {
      blocker: state.blocker,
      extraListsApplied: state.extraListsApplied,
      extraListErrors: state.extraListErrors,
    };
  }
  const opts = options || {};
  state.session = session;
  state.storeGet = typeof opts.storeGet === 'function' ? opts.storeGet : null;
  state.storeSet = typeof opts.storeSet === 'function' ? opts.storeSet : null;
  state.notify = typeof opts.notify === 'function' ? opts.notify : null;

  let settingsEnabled;
  if (typeof state.storeGet === 'function') {
    try {
      const settings = await state.storeGet('settings');
      if (settings && typeof settings.adblockEnabled === 'boolean') {
        settingsEnabled = settings.adblockEnabled;
      }
    } catch (err) {
      console.error('Adblock: could not read settings:', err);
    }
  }
  state.enabled = typeof opts.enabled === 'boolean' ? opts.enabled : settingsEnabled !== false;

  const cachePath =
    opts.cachePath === null
      ? undefined
      : opts.cachePath || path.join(app.getPath('userData'), 'adblock-engine.bin');
  const created = await createEngine({
    fetchImpl: opts.fetchImpl,
    cachePath,
    extraLists: opts.extraLists || [],
  });
  state.blocker = created.blocker;
  state.extraListsApplied = created.extraListsApplied;
  state.extraListErrors = created.extraListErrors;
  for (const failure of created.extraListErrors) {
    console.warn('Adblock: extra list skipped:', failure.name, '-', failure.error);
  }

  await _loadWhitelist();
  if (state.enabled) {
    _registerBlocking();
  }
  state.initialized = true;
  return created;
}

/** Stop blocking in the session (listeners/preload removed, engine kept). */
function disableAdblock() {
  _unregisterBlocking();
  state.enabled = false;
}

/** Re-enable blocking after `disableAdblock()` (no-op if never initialised). */
function enableAdblock() {
  if (!state.initialized || !state.session || !state.blocker) {
    return;
  }
  state.enabled = true;
  _registerBlocking();
}

/** Whether blocking is currently active. */
function isEnabled() {
  return state.initialized && state.enabled;
}

/**
 * Blocked-request counts for a tab (keyed by webContents id).
 * Returns `{ blocked, trackers }`; unknown tabs report zeros.
 */
function getBlockedCount(webContentsId) {
  const id = Number(webContentsId);
  if (!Number.isFinite(id)) {
    return { blocked: 0, trackers: 0 };
  }
  const entry = state.counts.get(id);
  return entry ? { blocked: entry.blocked, trackers: entry.trackers } : { blocked: 0, trackers: 0 };
}

/** Reset the counters for one tab (e.g. when the renderer discards a tab). */
function resetCount(webContentsId) {
  const id = Number(webContentsId);
  if (Number.isFinite(id)) {
    state.counts.delete(id);
  }
}

/** Synchronous whitelist check against the in-memory list (loaded at init). */
function isWhitelisted(host) {
  return _isWhitelistedHost(_normalizeHost(host));
}

/** Re-read the whitelist from the store (e.g. after an external edit). */
async function refreshWhitelist() {
  await _loadWhitelist();
  return [...state.whitelist].sort();
}

/**
 * Toggle the whitelist for a site. Accepts a full URL or a bare hostname.
 * @returns {Promise<{whitelisted: boolean, host: string}>}
 */
async function toggleWhitelist(hostOrUrl) {
  const host = _normalizeHost(hostOrUrl);
  if (!host) {
    throw new Error('toggleWhitelist: a URL or hostname is required.');
  }
  const wasListed = _isWhitelistedHost(host);
  if (wasListed) {
    // Remove the entry that matched (it may be a parent domain).
    for (const entry of [...state.whitelist]) {
      if (hostMatches(host, entry)) {
        state.whitelist.delete(entry);
      }
    }
  } else {
    state.whitelist.add(host);
  }
  await _saveWhitelist();
  return { whitelisted: !wasListed, host };
}

/**
 * Decide a `webContents.setWindowOpenHandler` call. Main wires it as:
 *   webContents.setWindowOpenHandler((details) => shouldAllowWindowOpen(details));
 *
 * Honest limit: Electron does NOT expose the user-gesture flag to
 * `setWindowOpenHandler`, so a real "was this a click?" check is impossible
 * here. This helper uses the two signals Chromium does expose:
 *  - `disposition`: link clicks and `target=_blank` open as
 *    `foreground-tab` / `background-tab` / `default` (user-driven) while
 *    scripted `window.open()` arrives as `new-window`;
 *  - same-origin: a scripted `new-window` popup is only allowed when it
 *    targets the same origin as the page that opened it.
 * Everything else (cross-origin scripted popups, non-web schemes) is denied.
 * This stops popup/popunder spam while keeping normal link clicks and
 * same-origin app popups working.
 *
 * @param {object} details The `setWindowOpenHandler` details object
 *   (`{ url, frameName, features, disposition, referrer, postBody }`).
 * @returns {{ action: 'allow' | 'deny' }}
 */
function shouldAllowWindowOpen(details) {
  const deny = { action: 'deny' };
  const allow = { action: 'allow' };
  if (!details || typeof details.url !== 'string' || !details.url) {
    return deny;
  }
  const url = details.url;
  if (url === 'about:blank') {
    // `window.open()` with no URL: allow only when opened from a real page.
    return details.referrer ? allow : deny;
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_err) {
    return deny;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return deny;
  }
  const disposition = details.disposition || 'default';
  if (disposition === 'foreground-tab' || disposition === 'background-tab' || disposition === 'default') {
    // User-driven navigation (link click, middle-click, target=_blank).
    return allow;
  }
  if (disposition === 'new-window') {
    // Scripted window.open(): same-origin only.
    if (details.referrer) {
      try {
        const opener = new URL(details.referrer);
        if (opener.origin === parsed.origin) {
          return allow;
        }
      } catch (_err) {
        return deny;
      }
    }
    return deny;
  }
  return deny;
}

/**
 * Wire the renderer's adblock IPC. Main calls this once, passing the real
 * `ipcMain`, after `initAdblock`.
 *
 * Channels (renderer calls them via `window.lb.adblock.*`):
 *  - `lb.adblock.getCount(tabId)` -> `{ blocked, trackers }`
 *  - `lb.adblock.toggleWhitelist(url)` -> `{ whitelisted, host }`
 * Main pushes `lb:adblock-update { tabId, blocked, trackers }` on each block
 * (see `notify` / broadcast in the module header).
 */
function registerIpc(ipcMain) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new Error('registerIpc: ipcMain with .handle() is required.');
  }
  ipcMain.handle('lb.adblock.getCount', (_event, tabId) => getBlockedCount(tabId));
  ipcMain.handle('lb.adblock.toggleWhitelist', async (_event, urlOrHost) =>
    toggleWhitelist(urlOrHost),
  );
}

/** Diagnostics for main / debugging; not part of the renderer IPC. */
function getStatus() {
  return {
    initialized: state.initialized,
    enabled: state.enabled,
    whitelist: [...state.whitelist].sort(),
    tabsTracked: state.counts.size,
    extraListsApplied: [...state.extraListsApplied],
    extraListErrors: [...state.extraListErrors],
  };
}

module.exports = {
  initAdblock,
  enableAdblock,
  disableAdblock,
  isEnabled,
  getBlockedCount,
  resetCount,
  isWhitelisted,
  toggleWhitelist,
  refreshWhitelist,
  shouldAllowWindowOpen,
  registerIpc,
  getStatus,
  // Re-exported for main/tests that need the engine or the preload path.
  getBlocker: () => state.blocker,
  getAdblockPreloadPath,
};
