'use strict';

/**
 * PopCorn Browser main-window preload.
 *
 * contextIsolation: true, nodeIntegration: false, sandbox: false.
 * Exposes EXACTLY ONE global — window.lb — via contextBridge. Nothing else
 * from the main process leaks into the renderer.
 *
 * Surface (see ARCHITECTURE.md IPC contract):
 *   lb.store    get(key) / set(key, value)
 *   lb.settings get() / set(patch)
 *   lb.app      getVersion() / getDefaultBrowserStatus() /
 *               setAsDefaultBrowser() / newWindow()
 *   lb.nav      goBack / goForward / reload / goHome (renderer-side helpers)
 *               + onOpenInTab(cb): main asks the renderer to open a URL in a
 *               new tab (cross-origin user-gesture popups, Chrome Web Store)
 *   lb.dl       getFormats / start / pause / resume / cancel / retry /
 *               openFolder / list + onProgress(cb)
 *   lb.adblock  getCount(tabId) / toggleWhitelist(url) + onUpdate(cb)
 *   lb.ext      list / enable / disable / remove / loadUnpacked / openFolder
 *             (PopCorn extensions only — no Chrome Web Store, no manifest.json)
 *   lb.popcornApi call(payload) / onResponse(cb) — window.popcorn bridge
 *   lb.profiles list / create / rename / switchTo / delete
 *   lb.vault    status / list / save / delete / getForOrigin (per profile)
 *   lb.shell    openPath(path) / showItemInFolder(path)
 *
 * Navigation note: the renderer owns the <webview> tab elements, so the main
 * process cannot drive them. lb.nav.* therefore dispatch a `lb:nav` CustomEvent
 * on window with detail { action, tabId }; the renderer app must listen for
 * it (window.addEventListener('lb:nav', ...)) and perform the matching
 * webview method (goBack / goForward / reload / loadURL(homePage)).
 * onProgress / onUpdate / onOpenInTab each return an unsubscribe function.
 */

const { contextBridge, ipcRenderer } = require('electron');

// Preload paths for <webview> tabs. In a sandboxed renderer the preload
// cannot require('path') — "module not found: path" — so the main process
// computes the absolute paths and answers this synchronous IPC (the
// handler is registered in src/main/ipc.js before the window is created).
// Falls back to {} when unavailable; the renderer then uses its relative
// fallback path (works when running from the project directory in dev).
let preloadPaths = {};
try {
  const res = ipcRenderer.sendSync('lb:get-preload-paths');
  if (res && typeof res === 'object') preloadPaths = res;
} catch (_) {
  preloadPaths = {};
}

/** Subscribe to a main->renderer push channel; returns an unsubscribe fn. */
function subscribe(channel, cb) {
  const listener = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('lb', {
  // Absolute preload paths for <webview> tabs (computed by main — the
  // sandboxed renderer preload cannot require('path') itself). The
  // renderer uses `paths.webviewPreload` (combined video-detect + reader)
  // for every tab webview. The relative fallbacks in the renderer only
  // work when running from the project directory in dev.
  paths: preloadPaths,

  store: {
    get: (key) => ipcRenderer.invoke('lb:store-get', key),
    set: (key, value) => ipcRenderer.invoke('lb:store-set', key, value),
  },

  settings: {
    get: () => ipcRenderer.invoke('lb:settings-get'),
    set: (patch) => ipcRenderer.invoke('lb:settings-set', patch),
  },

  app: {
    // App version from package.json (About dialog); '0.1.0' fallback lives
    // in main. Default-browser status/set run in main via
    // app.isDefaultProtocolClient / app.setAsDefaultProtocolClient (http +
    // https, xdg-settings on Linux) and report the real outcome.
    getVersion: () => ipcRenderer.invoke('lb:app-version'),
    getDefaultBrowserStatus: () => ipcRenderer.invoke('lb:default-browser-get'),
    setAsDefaultBrowser: () => ipcRenderer.invoke('lb:default-browser-set'),
    newWindow: () => ipcRenderer.invoke('lb:new-window'),
    // Private window: in-memory partition, no history, no saved passwords.
    newPrivateWindow: () => ipcRenderer.invoke('lb:new-private-window'),
    // Process memory for the Seed indicator.
    getMemoryInfo: () => ipcRenderer.invoke('lb:app-memory'),
  },

  nav: {
    goBack: (tabId) => {
      window.dispatchEvent(new CustomEvent('lb:nav', { detail: { action: 'goBack', tabId } }));
      return true;
    },
    goForward: (tabId) => {
      window.dispatchEvent(new CustomEvent('lb:nav', { detail: { action: 'goForward', tabId } }));
      return true;
    },
    reload: (tabId) => {
      window.dispatchEvent(new CustomEvent('lb:nav', { detail: { action: 'reload', tabId } }));
      return true;
    },
    goHome: (tabId) => {
      window.dispatchEvent(new CustomEvent('lb:nav', { detail: { action: 'goHome', tabId } }));
      return true;
    },
    // Main asks the renderer to open a URL in a new tab.
    onOpenInTab: (cb) => subscribe('lb:open-url-in-tab', cb),
  },

  dl: {
    getFormats: (url) => ipcRenderer.invoke('lb:dl-get-formats', url),
    start: (opts) => ipcRenderer.invoke('lb:dl-start', opts),
    pause: (jobId) => ipcRenderer.invoke('lb:dl-pause', jobId),
    resume: (jobId) => ipcRenderer.invoke('lb:dl-resume', jobId),
    cancel: (jobId) => ipcRenderer.invoke('lb:dl-cancel', jobId),
    retry: (jobId) => ipcRenderer.invoke('lb:dl-retry', jobId),
    openFolder: (jobId) => ipcRenderer.invoke('lb:dl-open-folder', jobId),
    openFile: (jobId) => ipcRenderer.invoke('lb:dl-open-file', jobId),
    remove: (jobId) => ipcRenderer.invoke('lb:dl-remove', jobId),
    deleteFile: (jobId) => ipcRenderer.invoke('lb:dl-delete-file', jobId),
    clearCompleted: () => ipcRenderer.invoke('lb:dl-clear-completed'),
    list: () => ipcRenderer.invoke('lb:dl-list'),
    // Progress pushes: { jobId, percent, speed, eta, status, filename }.
    onProgress: (cb) => subscribe('lb:dl-progress', cb),
    // Network-detected media pushes from main:
    // { webContentsId, media: { url, pageUrl, title, duration, source } }.
    onMediaDetected: (cb) => subscribe('lb:dl-media-detected', cb),
  },

  adblock: {
    getCount: (tabId) => ipcRenderer.invoke('lb:adblock-get-count', tabId),
    toggleWhitelist: (url) => ipcRenderer.invoke('lb:adblock-toggle-whitelist', url),
    // Block-count pushes: { tabId, blocked, trackers }.
    onUpdate: (cb) => subscribe('lb:adblock-update', cb),
  },

  reader: {
    // Main-process extraction. `webContentsId` is the guest webview's
    // webContents id (webview.getWebContentsId()), NOT the renderer's tab id.
    extract: (webContentsId) => ipcRenderer.invoke('lb:reader.extract', webContentsId),
  },

  // PopCorn extensions (v0.3.0): popcorn.json folders only — Chrome
  // manifests and the Chrome Web Store are gone (POPCORN-EXTENSIONS.md).
  // list() returns { ok, extensions: [...], refused: [...], dir }.
  ext: {
    list: () => ipcRenderer.invoke('lb:ext-list'),
    enable: (id) => ipcRenderer.invoke('lb:ext-enable', id),
    disable: (id) => ipcRenderer.invoke('lb:ext-disable', id),
    remove: (id) => ipcRenderer.invoke('lb:ext-remove', id),
    loadUnpacked: () => ipcRenderer.invoke('lb:ext-load-unpacked'),
    openFolder: () => ipcRenderer.invoke('lb:ext-open-folder'),
  },

  // window.popcorn calls from content scripts: the renderer forwards the
  // call to main and main answers the exact webview that asked.
  popcornApi: {
    call: (payload) => ipcRenderer.invoke('lb:popcorn-api', payload),
    onResponse: (cb) => subscribe('lb:popcorn-api-response', cb),
  },

  // PopCorn Profiles: several accounts at once, each with its own session
  // partition + vault. list() returns { profiles, activeProfileId }.
  // onChange fires (in every window) whenever a profile is created,
  // renamed, switched or deleted — anywhere, including another window —
  // so the switcher never shows a stale list.
  profiles: {
    list: () => ipcRenderer.invoke('lb:profiles-list'),
    create: (name) => ipcRenderer.invoke('lb:profiles-create', name),
    rename: (id, name) => ipcRenderer.invoke('lb:profiles-rename', id, name),
    switchTo: (id) => ipcRenderer.invoke('lb:profiles-switch', id),
    delete: (id) => ipcRenderer.invoke('lb:profiles-delete', id),
    onChange: (cb) => subscribe('lb:profiles-changed', cb),
  },

  // Encrypted password vault (one per profile; none in private windows).
  vault: {
    status: (profileId) => ipcRenderer.invoke('lb:vault-status', profileId),
    list: (profileId) => ipcRenderer.invoke('lb:vault-list', profileId),
    save: (profileId, entry) => ipcRenderer.invoke('lb:vault-save', profileId, entry),
    delete: (profileId, id) => ipcRenderer.invoke('lb:vault-delete', profileId, id),
    getForOrigin: (profileId, origin) =>
      ipcRenderer.invoke('lb:vault-get-for-origin', profileId, origin),
  },

  shell: {
    openPath: (filePath) => ipcRenderer.invoke('lb:shell-open-path', filePath),
    showItemInFolder: (filePath) =>
      ipcRenderer.invoke('lb:shell-show-item-in-folder', filePath),
  },
});
