# Core module — MODULE.md

The core module is the Electron shell of PopCorn Browser: window, session,
menu, IPC wiring, data store, preload bridge, build config, installer, and
README. It owns `package.json`, `vite.config.js`, `index.html`,
`src/main/**`, `src/preload/main-preload.js`, `install.sh`, `README.md`,
`.gitignore`.

## What was built

| File | Purpose |
| ---- | ------- |
| `package.json` | Scripts (`dev`, `build`, `build:linux`, `start`, `preview`), core deps, electron-builder config (`com.popcorn.browser`, AppImage + deb, Network;WebBrowser). |
| `vite.config.js` | React plugin, `base: './'`, `outDir: 'dist/renderer'`, dev server on port 5173. |
| `index.html` | Renderer entry; dark `#0f1115` background on `html/body/#root` so there is no white flash while the bundle loads. |
| `src/main/main.js` | BrowserWindow (1280×800, dark), shared `persist:main` session, safe Chromium switches, minimal menu, central `window.open` handling for the main window and every tab webview, `will-download` interception, deferred init of optional modules with graceful fallback. |
| `src/main/store.js` | JSON-file store under `app.getPath('userData')` (one file per key), atomic writes (temp file + rename), history capped at 1000, settings merged over defaults. |
| `src/main/ipc.js` | All `ipcMain.handle` registrations for store/settings/downloader/adblock/extensions/shell. No window creation here. |
| `src/preload/main-preload.js` | contextBridge exposing ONLY `window.lb` (`store`, `settings`, `nav`, `dl`, `adblock`, `ext`, `shell`). |
| `install.sh` | Idempotent distro-aware installer for `ffmpeg` + `yt-dlp` (apt/dnf/pacman first, pip/binary fallbacks for yt-dlp, static-build note for ffmpeg). |
| `README.md` | Install/run docs, file structure, honest limits, marked merge points for the adblock/extensions honesty notes. |
| `.gitignore` | `node_modules`, `dist`, `release`, `out`, `*.log`, `userData`. |

## Electron version pinned — and why

**Pinned: Electron `44.11.5` (exact, no caret).**

Checked against npm on 2026-11-20:

- Latest Electron at the time is **45.4.1**.
- `electron-chrome-extensions@4.10.0` (the extensions library) declares **no**
  peer dependency on Electron, but its own `devDependencies` pin
  `electron: ^44.1.0` — i.e. the library was developed and tested against the
  Electron 44 line. Its README says "the latest version of Electron is
  recommended" with a minimum of v35.0.0-beta.8, but the `^44.1.0` dev
  dependency is the only concrete, testable ceiling the package publishes.
  Electron 45 is one major version past what the library was built against,
  so 45.x is **untested** with this library, not proven incompatible.
- `@cliqz/adblocker-electron@1.34.0` declares `peerDependencies:
  { electron: '>11' }`, so it accepts Electron 44 without issue.

Decision: pin the highest Electron 44.x release, **44.11.5**, rather than
chasing 45.4.1. This keeps the extensions library inside the range its
authors actually built and tested, while staying on a current, supported
Electron line (Chromium in the 140s). If the extensions agent verifies
`electron-chrome-extensions` against Electron 45, the pin can be bumped to
`45.4.1` with a one-line change in `package.json` — nothing in the core
module depends on Electron 44-specific APIs.

## Integration notes for the other modules

### Optional-module loading (graceful fallback)

`main.js` loads the three other modules with `tryRequire()` at startup. If a
module file is missing or throws on load, a console warning is printed and
the app still starts; the affected IPC handlers return
`{ ok: false, error: '...' }` instead of crashing. Modules are *initialised*
after first paint (`ready-to-show` → `setImmediate(initOptionalModules)`),
so a slow adblock list load cannot delay the first tab.

### Adblock module (`src/adblock/index.js`)

Expected exports (all optional except the behaviour below):

- `init(session, store)` — preferred entry point; called with the shared
  `persist:main` session and the store module. If `init` is absent,
  `enable(session)` is called instead.
- `getCount(tabId)` → `{ blocked, trackers }` (IPC `lb:adblock-get-count`).
- `toggleWhitelist(url)` → `{ whitelisted: boolean }` (IPC
  `lb:adblock-toggle-whitelist`). If the module is absent, `ipc.js` falls
  back to toggling the hostname in `settings.adblockWhitelist` directly, so
  the toggle still works and the module picks the list up later.
- `setUpdateEmitter(fn)` — if present, the module calls `fn({ tabId,
  blocked, trackers })` whenever a count changes; main forwards it to the
  renderer as `lb:adblock-update`.
- Whitelist storage: `settings.adblockWhitelist`, an array of hostnames
  (already in the store defaults).

Popup rule (shared with the adblock module): `main.js` denies `window.open`
unless it comes from a user gesture; same-origin user-gesture popups are
allowed as windows, cross-origin user-gesture popups are denied as windows
and re-opened as tabs via `lb:open-url-in-tab`. The handler is installed on
the main window **and** on every tab webview via `app.on('web-contents-created')`.

### Extensions module (`src/extensions/index.js`)

Expected exports:

- `init(session, mainWindow)` — called after first paint with the shared
  session and the main window (needed for extension popups / action clicks).
- `list()` → `[{ id, name, version, enabled, permissions, icons }]`
  (IPC `lb:ext-list`). Fallback when absent: Electron's built-in
  `session.extensions.getAllExtensions()`.
- `enable(id)` / `disable(id)` → result object (IPC `lb:ext-enable` /
  `lb:ext-disable`). There is no built-in Electron equivalent, so without the
  module these return `{ ok: false, error: ... }`.
- `remove(id)` → result object (IPC `lb:ext-remove`). Fallback:
  `session.extensions.removeExtension(id)`.
- `loadUnpacked()` → result object (IPC `lb:ext-load-unpacked`). Fallback:
  folder dialog + `session.extensions.loadExtension(dir)`.
- `lb:ext-open-store` is wired in core: it sends `lb:open-url-in-tab` with
  `https://chromewebstore.google.com/` to the renderer (the renderer opens
  it as a new tab).

`webPreferences` note: the main window uses `sandbox: false`, as required by
`electron-chrome-extensions`.

### Downloader module (`src/downloader/manager.js`)

Expected exports:

- `handleWillDownload(event, item, webContents)` → `true` if the manager
  took over the download (it must call `event.preventDefault()` itself and
  start a managed download), `false`/undefined to let Chromium's default
  download proceed. When the module is absent, main sets the save path to
  the OS default Downloads folder and Chromium handles the download.
- `getFormats(url)`, `start(opts)`, `pause(jobId)`, `resume(jobId)`,
  `cancel(jobId)`, `retry(jobId)`, `openFolder(jobId)`, `list()` — wired
  1:1 to the `lb:dl-*` IPC channels in `src/main/ipc.js`.
- `setProgressEmitter(fn)` — if present, the module calls
  `fn({ jobId, percent, speed, eta, status, filename })`; main forwards it
  to the renderer as `lb:dl-progress` (the renderer subscribes via
  `lb.dl.onProgress(cb)`).
- Job records are persisted through the store key `downloads`
  (`store.get('downloads')` / `store.set('downloads', jobs)`).

### Renderer agent notes

- `window.lb.nav.*` are **renderer-side helpers**: the preload dispatches a
  `lb:nav` CustomEvent on `window` with `detail: { action, tabId }`
  (`action` is `goBack` | `goForward` | `reload` | `goHome`). The renderer
  must add `window.addEventListener('lb:nav', handler)` and perform the
  matching `<webview>` method; `goHome` loads `settings.homePage`.
- The renderer must also subscribe to `lb.nav.onOpenInTab(cb)` (event
  `lb:open-url-in-tab`) and open the URL in a new tab — this is how
  cross-origin user-gesture popups and the Chrome Web Store reach the UI.
- Tab webviews must use `partition="persist:main"` and the two webview
  preloads (`src/preload/video-detect.js`, `src/preload/reader.js`).
- `lb.dl.onProgress(cb)` and `lb.adblock.onUpdate(cb)` each return an
  unsubscribe function; call it on unmount.

### Dependencies owned by other modules

`package.json` intentionally contains **only the core dependencies**. The
adblock, extensions, downloader and reader modules each list their own npm
dependencies in their own `DEPS.md`; those are merged into `package.json` in
a later phase (see `ARCHITECTURE.md`). Do not add them here unilaterally.

## Verification

- `node --check` passes on `src/main/main.js`, `src/main/store.js`,
  `src/main/ipc.js`, `src/preload/main-preload.js` (plain CommonJS).
- `vite.config.js` is ESM; verified with `node --input-type=module --check`.
- `bash -n install.sh` passes.
- `npm install` was **not** run (per the build plan — dependencies are
  merged in a later phase), so the app has not been launched yet.
