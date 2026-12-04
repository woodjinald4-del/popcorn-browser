> **RETIRED in v0.3.0 — DO NOT USE.** The Chrome extension system
> (electron-chrome-extensions + Chrome Web Store) was replaced by the
> PopCorn-only system in `src/popcorn-extensions/` (see
> POPCORN-EXTENSIONS.md). This folder is kept as an archive only: it is
> not loaded by main.js, not listed in package.json `build.files`, and
> its npm dependencies were removed. `main.js` no longer calls any of
> the exports documented below.

# Extensions — module notes

## What it is

Chrome extension support for PopCorn Browser: load/unpack/install extensions,
list them with permissions, enable/disable/remove them, and install from the
Chrome Web Store — all in the `persist:main` session.

## Public API (`src/extensions/index.js`)

```js
const extensions = require('./src/extensions/index.js');

// Once, after app ready, in main:
await extensions.initExtensions(session, {
  storeGet, storeSet,   // app store (persisted disabled/unpacked registry)
  onCreateTab,          // optional: (details) => [webContents, window]
  onSelectTab,          // optional: (webContents, window) => void
  onRemoveTab,          // optional: (webContents, window) => void
  onCreateWindow,       // optional: (details) => window
  onRemoveWindow,       // optional: (window) => void
  autoUpdate,           // optional, default false
});
extensions.registerIpc(ipcMain);

// As tabs change (for chrome.tabs inside extensions):
extensions.addTab(webContents, browserWindow);
extensions.selectTab(webContents);
extensions.removeTab(webContents);
```

| Export | Signature | Notes |
|---|---|---|
| `initExtensions(session, options)` | `async -> { extensions }` | Creates `ElectronChromeExtensions`, enables the Web Store in the session, reloads remembered unpacked extensions. Idempotent per session. |
| `listExtensions()` | `-> [{ id, name, version, enabled, permissions, icons }]` | Loaded extensions plus disabled ones (merged from the persisted registry, since Electron does not report unloaded extensions). `permissions` merges `permissions` + `host_permissions` (+ `optional:`-prefixed optional ones). `icons` maps size → `chrome-extension://<id>/<path>`. |
| `enableExtension(id)` | `async -> boolean` | Loads a disabled extension again from its recorded path. |
| `disableExtension(id)` | `async -> boolean` | Unloads the extension and records its path (files NOT deleted). |
| `removeExtension(id)` | `async -> boolean` | Unloads + forgets. Web Store extensions are fully uninstalled (files under `<userData>/Extensions` deleted); unpacked extensions are only unloaded — the user's source folder is never deleted. |
| `loadUnpacked()` | `async -> { id, name, version } \| null` | Folder dialog → `session.loadExtension`. `null` when the user cancels. The folder is remembered for the next launch. |
| `openStore()` | `-> string` | Returns `https://chromewebstore.google.com/` — the renderer opens it in a tab. |
| `addTab(tab, window)` / `removeTab(tab)` / `selectTab(tab)` | | Tab bookkeeping for `chrome.tabs`. |
| `registerIpc(ipcMain)` | `-> void` | Wires `lb.ext.list`, `lb.ext.enable`, `lb.ext.disable`, `lb.ext.remove`, `lb.ext.loadUnpacked`, `lb.ext.openStore`. |
| `CHROME_WEB_STORE_URL` | string | The store URL. |

### IPC contract (renderer side, via `window.lb`)

- `lb.ext.list()` → `[{ id, name, version, enabled, permissions, icons }]`
- `lb.ext.enable(id)` / `lb.ext.disable(id)` / `lb.ext.remove(id)` → `boolean`
- `lb.ext.loadUnpacked()` → `{ id, name, version } | null`
- `lb.ext.openStore()` → Chrome Web Store URL string

### Persistence

State lives under the store key **`extensionsState`**:
`{ disabled: [{ id, path, name, version, source }], unpacked: [{ id, path }] }`,
via the same `{ storeGet, storeSet }` interface as the adblock module.
Web Store extensions live under `<userData>/Extensions/<id>/<version>_0/`
(managed by `electron-chrome-web-store`).

## Enable/disable — honest implementation note

Electron has **no enable/disable API for extensions**, and neither does
`electron-chrome-extensions`. Disabling is implemented as unload + remember:
`disableExtension` calls `session.removeExtension(id)` and records the
extension's on-disk path; `enableExtension` calls `session.loadExtension`
on that path again. Disabled ids are also passed as `denylist` to
`installChromeWebStore`, so a relaunch does not silently re-enable them.
Enabling fails with a clear error if the extension's folder was deleted
outside the app.

## Isolated contexts

Extensions run in isolated contexts — Electron's default. Content scripts
execute in isolated worlds, extension pages run with `contextIsolation:
true`, and extension code never shares a JavaScript context with page code
or with the browser UI.

## Honest limits — MV3, Web Store, and API coverage

- **Electron implements a subset of the `chrome.*` APIs, not all of them.**
  Extensions that depend on APIs Electron does not implement will not work
  fully (or at all) in PopCorn Browser. This module was verified at the API
  level against the published packages, **not** by runtime-testing individual
  extensions — no Electron runtime is installed in this workspace, so no
  specific extension (uBlock Origin, Dark Reader, etc.) has been verified to
  work here.
- **Manifest V3:** MV3 background service workers are supported on
  Electron 35+ via service-worker preload scripts (Electron 44 is used
  here). MV3 extensions are therefore the ones expected to work best.
  MV2 extensions that rely on `chrome.webRequest` **blocking** (the classic
  MV2 adblocker model) are not supported by Electron's extension host — an
  MV3 `declarativeNetRequest` extension is the working equivalent. Note the
  app already ships its own list-based adblocker (see `src/adblock/`), so
  installing a second blocker extension is redundant.
- **Web Store installs** download a `.crx` from Google's update service and
  require network access. One-click install from the store page works because
  `initExtensions` calls `installChromeWebStore` for the session (no Google
  sign-in required). Some store listings may refuse non-Chrome clients or be
  region-restricted — that was not runtime-verified. Auto-update is off by
  default (`autoUpdate: false`); the main agent can enable it.
- **Tab/window creation from extensions** (`chrome.tabs.create`,
  `chrome.windows.create`) only works if main passes `onCreateTab` /
  `onCreateWindow` callbacks that create real tabs/windows in this app's tab
  model. Without them those calls do nothing. Likewise `chrome.tabs` only
  knows about tabs main registers via `addTab`/`selectTab`/`removeTab`.
- **Unpacked extensions are not persisted by Electron itself** — this module
  remembers their paths and reloads them at launch. If a folder is moved or
  deleted, the reload is skipped with a warning and the entry is forgotten.

## ExtensionManager (`src/renderer/components/ExtensionManager.jsx`)

Props: `{ extensions, onToggle, onRemove, onLoadUnpacked, onInstallFromStore }`.
Lists each extension with icon (or initial-letter fallback), name, version,
id, permissions, an enable/disable checkbox (calls
`onToggle(id, enabled)`), and a Remove button (calls `onRemove(id)`).
Header buttons call `onLoadUnpacked()` and `onInstallFromStore()`. A note
under the header states the isolated-contexts and partial-API limits.

## Integration notes / open points for the core agent

1. Call `initExtensions(session, { storeGet, storeSet, ... })` after
   `app.whenReady`, then `registerIpc(ipcMain)`. The session must be the
   same `persist:main` session the webviews use.
2. Call `addTab`/`selectTab`/`removeTab` as tabs are created, activated and
   closed (pass the tab's **guest** webContents:
   `webContents.fromId(webview.getWebContentsId())`, plus the owning
   BrowserWindow).
3. **Packaging:** `electron-chrome-extensions/preload` and
   `electron-chrome-web-store/preload` must resolve at runtime — the
   production `node_modules` must be included in the packaged app. (ARCHITECTURE.md's
   electron-builder `files` list names only `dist/**`, `src/main/**`,
   `src/preload/**`, `package.json`; electron-builder includes production
   dependencies by default, but verify the packaged app actually contains
   them.)
4. **Unresolved conflict — `sandbox` flag.** ARCHITECTURE.md says the main
   window uses `sandbox: false` "(needed for electron-chrome-extensions)",
   while the `electron-chrome-extensions` README's advanced example sets
   `sandbox: true` ("Required for extension preload scripts") on the window
   hosting extensions. Both cannot be the whole story; this module sets no
   window options, so the core agent must test which value the packaged
   build needs and record the result. Do not assume either.
5. `<browser-action-list>` (extension toolbar buttons/popups) is provided by
   `electron-chrome-extensions/browser-action` and needs a preload injection
   in the renderer — that UI element is the renderer agent's / core agent's
   job; this module only enables the underlying API support
   (`handleCRXProtocol` is called here so extension icons resolve).
