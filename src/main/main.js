'use strict';

/**
 * PopCorn Browser — Electron main process (v0.3.0).
 *
 * Responsibilities (core module):
 *  - Create BrowserWindows (dark, 1280x800) and load the renderer
 *    (Vite dev server in dev, dist/renderer in production).
 *  - Own the session partitions:
 *      * `persist:main` — the 'default' profile (unchanged from v0.2.1,
 *        so existing cookies/storage/logins survive the upgrade);
 *      * `persist:profile-<id>` — one per PopCorn Profile, so several
 *        accounts stay signed in at the same time without mixing;
 *      * `private` (no `persist:` prefix) — private windows: an
 *        in-memory partition, nothing is written to disk and nothing
 *        survives the window closing.
 *  - Apply a small, commented list of real, safe Chromium switches. No
 *    telemetry is enabled anywhere (no crashReporter, no autoUpdater).
 *  - Minimal application menu.
 *  - Central window-open handling for the main window AND every tab webview:
 *    popups are denied unless they come from a user gesture; same-origin
 *    user-gesture popups are allowed as windows, cross-origin user-gesture
 *    popups are routed to the renderer to open as a new tab instead.
 *  - Intercept `will-download` and hand it to the download manager
 *    (src/downloader/manager.js) when that module is present.
 *  - Wire all IPC channels (src/main/ipc.js) and initialise the optional
 *    adblock / PopCorn extensions / downloader modules after first paint,
 *    with graceful fallback if a module file is missing — the app must
 *    still start and browse without them.
 *  - Inject PopCorn extension content scripts into tab webviews after
 *    load (src/popcorn-extensions/index.js).
 *  - Own one encrypted password vault per profile
 *    (src/passwords/vault.js). Private windows get no vault at all.
 *
 * Optional-module integration contract (see src/main/MODULE.md for details):
 *  - src/adblock/index.js:    init(session, store) | enable(session),
 *                              getCount(tabId), toggleWhitelist(url),
 *                              setUpdateEmitter(fn)
 *    NOTE: the adblock module keeps a single global session — it is
 *    initialised on the MAIN session only. Extra profiles and private
 *    windows browse without adblocking in v0.3.0 (documented in README).
 *  - src/popcorn-extensions/index.js: createPopcornExtensions({ userDataDir,
 *                              storeGet, storeSet }) -> list/enable/disable/
 *                              remove/loadUnpacked/getContentScriptsForUrl/
 *                              storageGet/storageSet/storageRemove.
 *    This REPLACES the Chrome extension system (electron-chrome-extensions
 *    + Chrome Web Store) that v0.2.1 used — see POPCORN-EXTENSIONS.md.
 *  - src/downloader/manager.js: handleWillDownload(event, item, webContents),
 *                              getFormats/start/pause/resume/cancel/retry/
 *                              openFolder/list, setProgressEmitter(fn)
 */

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, dialog, session, safeStorage } = require('electron');

const store = require('./store');
const profiles = require('./profiles');
const { createVault } = require('../passwords/vault');
const { registerIpcHandlers } = require('./ipc');

// ---------------------------------------------------------------------------
// Chromium command-line switches.
//
// Small, deliberate list. Every switch here is a real Chromium switch.
// Deliberately NOT used: `disable-background-networking` — it is too
// aggressive for a browser (it would break component updates, variations
// seeds and other background services a browser legitimately needs).
// ---------------------------------------------------------------------------

// Running as root: Chromium's sandbox refuses to start as uid 0, and
// Electron exits immediately with:
//   FATAL: Running as root without --no-sandbox is not supported.
// (exit code 133, "Trace/breakpoint trap" — the app never opens, with no
// window and no other explanation). This is the most common "it never
// opens" report when the app is launched from a root shell, via sudo, or
// from a root desktop session — verified 2026-11-20: the packaged build
// run as root died this way instantly, while the same build with
// --no-sandbox stayed open.
//
// IMPORTANT: this appendSwitch alone does NOT fix a root launch — the
// FATAL fires during Electron startup, before main.js is even loaded
// (verified: no main-process output at all before the FATAL). The real
// fix is the launcher installed by the electron-builder afterPack hook
// (scripts/after-pack.js): it renames the real binary to `<name>.bin`
// and puts a small shell script in its place that adds --no-sandbox
// when it detects uid 0. The appendSwitch below is kept only as a
// safety net for any path that reaches main.js as root without the
// launcher (it is harmless otherwise). Non-root launches are untouched
// by both: the launcher passes them through unchanged and the switch is
// only appended for uid 0. Running as a normal user is still preferred.
if (typeof process.geteuid === 'function' && process.geteuid() === 0) {
  app.commandLine.appendSwitch('no-sandbox');
  console.warn('[main] Running as root: --no-sandbox enabled automatically (Chromium sandbox is unsupported as uid 0).');
}

// Disable features the browser does not need and that would otherwise phone
// home or add UI noise. These are all real Chromium feature flags:
//   Translate     — built-in page-translation infobar/service.
//   MediaRouter   — Chromecast / Cast discovery on the local network.
//   OptimizationHints — fetches optimisation hints from Google servers.
app.commandLine.appendSwitch(
  'disable-features',
  'Translate,MediaRouter,OptimizationHints'
);

const MAIN_SESSION_PARTITION = 'persist:main';
const PRIVATE_SESSION_PARTITION = 'private'; // no persist: -> in-memory only
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';

let mainWindow = null;
let mainSession = null;

// Optional modules, loaded once with graceful fallback (see tryRequire).
const modules = {
  downloader: null,
  adblock: null,
  popcornExtensions: null,
  reader: null,
};

// One Electron session per profile partition (created lazily, then kept —
// a session object is cheap and its cookies/storage live on disk anyway).
const profileSessions = new Map(); // partition -> session

// One encrypted password vault per profile (created lazily).
const profileVaults = new Map(); // profileId -> vault

/**
 * Require an optional module. Returns the module, or null (with a console
 * warning) when the file is missing or fails to load, so the app still
 * starts without it.
 */
function tryRequire(relativePath, label) {
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    return require(relativePath);
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') {
      console.warn(`[main] ${label} module not found (${relativePath}); continuing without it.`);
    } else {
      console.warn(`[main] ${label} module failed to load (${relativePath}): ${err.message}; continuing without it.`);
    }
    return null;
  }
}

/** Send an event to the main window's renderer (no-op if gone). */
function sendToRenderer(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

/** Send an event to every open window's renderer. */
function broadcastToRenderers(channel, ...args) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send(channel, ...args);
      } catch (_) {
        // a window closing mid-broadcast must not break the rest
      }
    }
  }
}

/** The BrowserWindow that hosts a guest webContents (via its embedder). */
function windowForGuest(contents) {
  try {
    const host = contents.hostWebContents;
    if (host && !host.isDestroyed()) {
      const win = BrowserWindow.fromWebContents(host);
      if (win) return win;
    }
  } catch (_) {
    // fall through to the main window
  }
  return mainWindow;
}

/** Send an event to the renderer that owns a guest webContents. */
function sendToGuestOwner(contents, channel, ...args) {
  const win = windowForGuest(contents);
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, ...args);
  }
}

/** Build the adapted downloader (manager instance + helpers). */
function loadDownloader() {
  const dlIndex = tryRequire('../downloader/index.js', 'Downloader');
  if (!dlIndex) return null;
  try {
    const settings = store.getSettings();
    const manager = dlIndex.createManager({
      storeGet: (key) => store.get(key),
      storeSet: (key, value) => store.set(key, value),
      downloadDir: settings && settings.downloadDir ? settings.downloadDir : undefined,
      maxConcurrent: settings && settings.maxConcurrentDownloads
        ? settings.maxConcurrentDownloads
        : undefined,
    });
    // ipc.js calls downloader.getFormats(url); the manager class does not
    // own it — it lives in yt-dlp.js and is re-exported by index.js.
    manager.getFormats = dlIndex.getFormats;
    // Navigation-triggered downloads: prevent the default Chromium
    // download and queue a managed 'direct' download instead.
    manager.handleWillDownload = (event, item) => {
      try {
        event.preventDefault();
        let outDir;
        try {
          const settings = store.getSettings();
          outDir = settings && settings.downloadDir ? settings.downloadDir : undefined;
        } catch (_) {
          outDir = undefined;
        }
        manager.start({
          url: item.getURL(),
          filename: item.getFilename(),
          formatId: 'direct',
          outDir,
        });
        return true;
      } catch (err) {
        console.error('[main] handleWillDownload failed:', err.message);
        return false;
      }
    };
    // Progress pushes to every window (downloads are global, not per-window).
    manager.on('progress', (payload) => broadcastToRenderers('lb:dl-progress', payload));
    return manager;
  } catch (err) {
    console.error('[main] downloader init failed:', err.message);
    return null;
  }
}

/** Build the adapted adblocker (initAdblock/getBlockedCount -> init/getCount). */
function loadAdblock() {
  const raw = tryRequire('../adblock/index.js', 'Adblock');
  if (!raw) return null;
  let notify = null;
  return {
    init: (session, storeArg) =>
      raw.initAdblock(session, {
        storeGet: (key) => storeArg.get(key),
        storeSet: (key, value) => storeArg.set(key, value),
        notify: (payload) => {
          if (typeof notify === 'function') notify(payload);
        },
      }),
    enable: () => raw.enableAdblock(),
    getCount: (webContentsId) => raw.getBlockedCount(webContentsId),
    toggleWhitelist: (url) => raw.toggleWhitelist(url),
    setUpdateEmitter: (fn) => {
      notify = fn;
    },
  };
}

/** Build the PopCorn extensions loader (replaces Chrome extensions). */
function loadPopcornExtensions() {
  const raw = tryRequire('../popcorn-extensions/index.js', 'PopCorn Extensions');
  if (!raw) return null;
  try {
    const loader = raw.createPopcornExtensions({
      userDataDir: app.getPath('userData'),
      storeGet: (key) => store.get(key),
      storeSet: (key, value) => store.set(key, value),
    });
    loader.loadDisabled().catch((err) => {
      console.warn('[main] popcorn extensions state failed to load:', err.message);
    });
    return loader;
  } catch (err) {
    console.error('[main] popcorn extensions init failed:', err.message);
    return null;
  }
}

function isDev() {
  return process.env.ELECTRON_DEV === '1' || process.env.ELECTRON_DEV === 'true';
}

/**
 * Create a browser window.
 *
 * @param {object} [options]
 * @param {boolean} [options.isPrivate] — private window: in-memory
 *   partition `private` (nothing persisted), renderer loads with
 *   `?private=1` so the UI shows the private indicator and skips history
 *   + password saving. Tabs in a private window all share that partition.
 */
function createBrowserWindow(options) {
  const isPrivate = !!(options && options.isPrivate);
  const partition = isPrivate ? PRIVATE_SESSION_PARTITION : MAIN_SESSION_PARTITION;
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: '#0f1115', // dark, matches index.html — no white flash
    show: false, // shown on ready-to-show, after first paint
    // titleBarStyle: default on Linux. A hidden title bar on Linux drops the
    // native window controls and drag region with no replacement yet, so we
    // keep the OS title bar here.
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'main-preload.js'),
      contextIsolation: true, // required by the preload contract
      sandbox: true,
      nodeIntegration: false,
      webviewTag: true, // tabs are <webview> elements in the renderer
      partition,
    },
  });

  if (isDev()) {
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
    win.loadURL(isPrivate ? `${devUrl}?private=1` : devUrl);
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    const file = path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html');
    if (isPrivate) win.loadFile(file, { query: { private: '1' } });
    else win.loadFile(file);
  }

  win.once('ready-to-show', () => {
    win.show();
    // Defer the optional modules until after first paint so startup stays
    // fast; they are not needed to render the first tab. Only the first
    // (main) window triggers this.
    if (win === mainWindow) setImmediate(initOptionalModules);
  });

  win.webContents.setWindowOpenHandler((details) =>
    handleWindowOpen(win.webContents, details),
  );

  return win;
}

function createWindow() {
  mainWindow = createBrowserWindow({ isPrivate: false });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  return mainWindow;
}

function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'New Private Window',
          accelerator: 'CommandOrControl+Shift+N',
          click: () => {
            createBrowserWindow({ isPrivate: true });
          },
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About PopCorn Browser',
          click: () => {
            dialog.showMessageBox({
              type: 'info',
              title: 'About PopCorn Browser',
              message: 'PopCorn Browser',
              detail:
                'A fast, lightweight Linux web browser.\nBuilt with Electron + React + Vite.',
              buttons: ['OK'],
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * Decide what happens for a window.open() / target=_blank navigation.
 *
 * Shared rule (main window + every tab webview, wired below via
 * `web-contents-created`):
 *  - No user gesture -> deny. This blocks popup/popunder spam.
 *  - User gesture + same origin (or about:blank) -> allow as a window.
 *  - User gesture + cross origin -> deny the window, but ask the renderer
 *    that owns the webview to open the URL as a new tab instead (the
 *    normal browser behaviour for a clicked link).
 */
function handleWindowOpen(contents, details) {
  const { url, userGesture, referrer } = details;

  if (!userGesture) {
    return { action: 'deny' };
  }

  if (url === 'about:blank') {
    return { action: 'allow' };
  }

  try {
    const targetOrigin = new URL(url).origin;
    const referrerOrigin = referrer && referrer.url ? new URL(referrer.url).origin : null;
    if (referrerOrigin && targetOrigin === referrerOrigin) {
      return { action: 'allow' };
    }
  } catch (err) {
    // Unparseable URL: deny rather than open something unexpected.
    console.warn(`[main] denying window.open with unparseable URL: ${url}`);
    return { action: 'deny' };
  }

  // Cross-origin link clicked by the user: open it as a tab, not a window.
  sendToGuestOwner(contents, 'lb:open-url-in-tab', url);
  return { action: 'deny' };
}

/**
 * Route navigation-triggered downloads into the download manager.
 *
 * When src/downloader/manager.js is present, its handleWillDownload(event,
 * item, webContents) takes over: it calls event.preventDefault() and starts
 * a managed download, and returns true. When it returns false (or the
 * module is absent), Chromium's default download proceeds and we point it
 * at the OS default Downloads folder.
 */
function handleWillDownload(event, item, webContents) {
  const manager = modules.downloader;
  if (manager && typeof manager.handleWillDownload === 'function') {
    try {
      if (manager.handleWillDownload(event, item, webContents) === true) {
        return;
      }
    } catch (err) {
      console.error('[main] download manager handleWillDownload failed:', err.message);
    }
  }

  const filename = item.getFilename();
  item.setSavePath(path.join(app.getPath('downloads'), filename));
}

/**
 * Inject the enabled PopCorn extensions' content scripts for a URL into a
 * tab webview. Runs on did-finish-load (document_idle). Each script is
 * wrapped so `window.popcorn.runtime.id` names the extension it came from
 * (see src/preload/popcorn-api.js).
 */
function injectPopcornContentScripts(contents, url) {
  const loader = modules.popcornExtensions;
  if (!loader || typeof loader.getContentScriptsForUrl !== 'function') return;
  if (!url || !/^https?:\/\//i.test(url)) return;
  let scripts;
  try {
    scripts = loader.getContentScriptsForUrl(url);
  } catch (err) {
    console.warn('[main] popcorn content-script lookup failed:', err.message);
    return;
  }
  for (const { extensionId, code } of scripts) {
    try {
      const wrapped =
        `window.__popcornExtensionId = ${JSON.stringify(extensionId)};\n` +
        `if (window.popcorn) window.popcorn.runtime.id = ${JSON.stringify(extensionId)};\n` +
        code;
      contents.executeJavaScript(wrapped).catch((err) => {
        console.warn(`[main] popcorn content script ${extensionId} failed:`, err.message);
      });
    } catch (err) {
      console.warn(`[main] popcorn content script ${extensionId} failed:`, err.message);
    }
  }
}

/** Load and initialise the optional modules (after first paint). */
async function initOptionalModules() {
  // --- Adblock (main session only — see the module contract above) -------
  if (modules.adblock) {
    const adblock = modules.adblock;
    if (typeof adblock.setUpdateEmitter === 'function') {
      adblock.setUpdateEmitter((payload) => broadcastToRenderers('lb:adblock-update', payload));
    }
    try {
      if (typeof adblock.init === 'function') {
        await adblock.init(mainSession, store);
      } else if (typeof adblock.enable === 'function') {
        adblock.enable(mainSession);
      } else {
        console.warn('[main] adblock module has neither init() nor enable(); blocking not started.');
      }
    } catch (err) {
      console.error('[main] adblock init failed:', err.message);
    }
  }

  // --- PopCorn extensions --------------------------------------------------
  // No session work needed: content scripts are injected per webview in
  // web-contents-created, and storage lives in plain JSON files.
}

/**
 * Get (creating on first use) the Electron session for a profile, with the
 * download + media-detection wiring attached. The 'default' profile uses
 * the already-created main session; the private partition is NOT routed
 * here (private windows get the bare in-memory session from their window
 * partition — downloads still work because will-download is attached to
 * the private session at window creation... see createBrowserWindow note).
 */
function getSessionForProfile(profileId) {
  const partition = profiles.partitionFor(profileId);
  if (partition === MAIN_SESSION_PARTITION) return mainSession;
  if (profileSessions.has(partition)) return profileSessions.get(partition);
  const sess = session.fromPartition(partition);
  setupSession(sess);
  profileSessions.set(partition, sess);
  return sess;
}

/** The encrypted password vault for a profile (lazy, one per profile). */
function vaultFor(profileId) {
  const id = profiles.sanitizeId(profileId) || 'default';
  if (profileVaults.has(id)) return profileVaults.get(id);
  const vault = createVault({
    userDataDir: app.getPath('userData'),
    safeStorage,
    fileName: profiles.vaultFileFor(id),
  });
  profileVaults.set(id, vault);
  return vault;
}

/**
 * Delete a profile's data: clear its session partition (cookies, storage,
 * cache) and delete its vault file. The 'default' profile can never be
 * deleted. Returns { ok } / { ok:false, error }.
 */
async function deleteProfileData(profileId) {
  const id = profiles.sanitizeId(profileId);
  if (!id || id === 'default') {
    return { ok: false, error: 'The Default profile cannot be deleted.' };
  }
  const partition = profiles.partitionFor(id);
  try {
    const sess = session.fromPartition(partition);
    await sess.clearStorageData();
  } catch (err) {
    console.warn(`[main] could not clear storage for profile ${id}:`, err.message);
  }
  profileSessions.delete(partition);
  profileVaults.delete(id);
  try {
    fs.unlinkSync(path.join(app.getPath('userData'), profiles.vaultFileFor(id)));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn(`[main] could not delete vault for profile ${id}:`, err.message);
    }
  }
  return { ok: true };
}

/** Process memory info for the Seed indicator (renderer). */
function getMemoryInfo() {
  try {
    const mem = process.getProcessMemoryInfo();
    return {
      ok: true,
      workingSetMB: Math.round((mem.workingSetSize || 0) / 1024),
      privateMB: Math.round((mem.privateBytes || 0) / 1024),
      processes: app.getAppMetrics().length,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Attach download routing + observe-only network media detection to a
 * session. Called once for the main session at startup and once per
 * profile session on first use (lazy). The private window's session gets
 * the same treatment at window creation time via getSessionForProfile...
 * — no: private sessions are deliberately NOT passed through here, so
 * they keep no will-download override? They DO need downloads: the
 * private window's session is created by the window itself; attach the
 * wiring the first time a private webview is created (see
 * web-contents-created below, which calls ensureSessionWired).
 */
const wiredSessions = new Set();

function setupSession(sess) {
  if (!sess || wiredSessions.has(sess)) return;
  wiredSessions.add(sess);

  // Route navigation-triggered downloads into the download manager.
  sess.on('will-download', handleWillDownload);

  // Observe-only network media detection (IDM-style grabber): watch
  // requests on the tab session for media URLs (.m3u8/.mpd/.mp4/.webm/
  // .mov/.m4a/videoplayback) and forward each new one to the renderer as
  // detected media for that tab. OBSERVE ONLY — the callback always
  // returns {} (no blocking, no redirect, no header change), so pages
  // keep working exactly as before. Segment files (.m4s) are skipped
  // and videoplayback URLs are deduped with the query string stripped,
  // since one video fires many chunk requests.
  const mediaSeen = new Map(); // webContentsId -> Set(dedupe key), capped
  const MEDIA_RE = /(\.m3u8|\.mpd|\.mp4|\.webm|\.mov|\.m4a)(\?|#|$)|videoplayback/i;
  sess.webRequest.onBeforeRequest(
    { urls: ['*://*/*'] },
    (details, callback) => {
      try {
        const url = details && details.url ? details.url : '';
        if (url && MEDIA_RE.test(url) && !/\.m4s(\?|#|$)/i.test(url)) {
          const wcId = details.webContentsId;
          let key = url;
          try {
            const parsed = new URL(url);
            if (/videoplayback/i.test(url)) key = `${parsed.origin}${parsed.pathname}`;
          } catch (_) { /* keep full URL as key */ }
          let seen = mediaSeen.get(wcId);
          if (!seen) {
            seen = new Set();
            mediaSeen.set(wcId, seen);
          }
          if (!seen.has(key)) {
            seen.add(key);
            if (seen.size > 50) {
              // Cap memory: drop the oldest keys once over the cap.
              const first = seen.values().next().value;
              seen.delete(first);
            }
            broadcastToRenderers('lb:dl-media-detected', {
              webContentsId: wcId,
              media: {
                url,
                pageUrl: details.referrer || '',
                title: '',
                duration: null,
                thumbnail: '',
                source: 'network',
                mediaType: /\.m4a(\?|#|$)/i.test(url) ? 'audio' : 'video',
              },
            });
          }
        }
      } catch (_) { /* detection must never break a request */ }
      callback({});
    },
  );
}

/**
 * Central window-open handling + PopCorn content-script injection for every
 * tab webview. Registered ONCE (not per session — setupSession runs once
 * per profile, and a second registration would inject each content script
 * twice).
 */
function setupWebContentsCreated() {
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() === 'webview') {
      contents.setWindowOpenHandler((details) => handleWindowOpen(contents, details));
      // PopCorn extension content scripts, injected after the page loads.
      contents.on('did-finish-load', () => {
        try {
          injectPopcornContentScripts(contents, contents.getURL());
        } catch (_) {
          // injection must never break the tab
        }
      });
    }
  });
}

app.whenReady().then(() => {
  store.init();

  // Load the optional modules once (graceful fallback if a file is missing).
  // Adapters (above) translate each module's real exports into the shape
  // ipc.js expects.
  modules.downloader = loadDownloader();
  modules.adblock = loadAdblock();
  modules.popcornExtensions = loadPopcornExtensions();
  modules.reader = tryRequire('../reader/index.js', 'Reader');

  mainSession = session.fromPartition(MAIN_SESSION_PARTITION);
  setupSession(mainSession);
  setupWebContentsCreated();
  // Wire the download/media wiring for every stored profile session now,
  // so a profile's first tab already behaves like the others (a webview
  // with a new partition creates its session lazily, and an unwired
  // session would fall back to Chromium's default download behaviour).
  try {
    const settings = store.getSettings();
    for (const p of profiles.normalizeProfiles(settings.profiles)) {
      if (p.id !== 'default') getSessionForProfile(p.id);
    }
  } catch (_) {
    // profile sessions wire lazily on first use otherwise
  }
  // The private in-memory session also needs download routing when a
  // private window opens: wire it lazily the first time it exists.
  try {
    setupSession(session.fromPartition(PRIVATE_SESSION_PARTITION));
  } catch (_) {
    // private session wiring is best-effort; created on demand otherwise
  }

  registerIpcHandlers({
    store,
    session: mainSession,
    sendToRenderer,
    broadcastToRenderers,
    sendToGuestOwner,
    modules,
    createWindow: (options) => createBrowserWindow(options),
    getSessionForProfile,
    vaultFor,
    deleteProfileData,
    getMemoryInfo,
  });

  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  // On Linux (and Windows) the app quits when the last window closes.
  // (macOS convention is to stay alive; PopCorn Browser targets Linux only.)
  app.quit();
});
