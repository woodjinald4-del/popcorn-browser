# Renderer module (MODULE.md)

React 18 + Vite + Tailwind CSS v3 renderer for PopCorn Browser Linux.
Entry: `main.jsx` renders `App.jsx` into `#root` (index.html is owned by the
core agent). Dark mode defaults on: `<html class="dark">` is toggled from
`settings.darkMode`.

## Files

- `main.jsx` — entry, mounts `<App />`, imports `index.css`.
- `App.jsx` — all app state and wiring (tabs, navigation, history,
  bookmarks, downloads, adblock counts, reader, toasts, keyboard shortcuts
  Ctrl+T / Ctrl+W). Renders TabBar, AddressBar, BookmarksBar, SidePanel,
  one `WebviewTab` per live tab, and the History/Downloads/Settings pages.
- `index.css` — Tailwind directives, dark base theme, custom scrollbars,
  `<webview>` sizing (flex fill), reader-article typography.
- `lib/lb.js` — `DEFAULT_SETTINGS` (mirrors the ARCHITECTURE.md schema),
  `resolveInput()` (URL vs search-engine fallback), `hostOf()`,
  `qualityToFormatId()`, `newId()`, defensive `getLb()`.
- `components/TabBar.jsx` — tabs with favicon/title/close/+ new tab,
  HTML5 drag-to-reorder, blocked-count badge, suspended-tab marker.
- `components/AddressBar.jsx` — back/forward/reload/stop/home, URL input
  (Enter commits, Esc reverts, focus selects all), lock icon, bookmark star,
  `ShieldButton`, reader button, downloads button, side-panel toggle.
- `components/BookmarksBar.jsx` — bookmark chips under the address bar.
- `components/SidePanel.jsx` — navigation (Browser/History/Downloads/
  Settings) + bookmark list.
- `components/WebviewTab.jsx` — one `<webview partition="persist:main">`
  per live tab; attaches all webview events, lazy-loads `src` on first
  mount, forwards `video-detected` / `download-link` ipc-messages.
- `pages/HistoryPage.jsx` — searchable history from `lb.store`, clear +
  per-item remove.
- `pages/DownloadsPage.jsx` — wraps the imported `DownloadManager`.
- `pages/SettingsPage.jsx` — General, Adblock, Downloader (default quality,
  format, folder), Extensions (imported `ExtensionManager`), Privacy,
  Appearance — every field reads/writes `lb.settings`.
- `../tailwind.config.js`, `../postcss.config.js` — Tailwind v3,
  `darkMode: 'class'`, content `./index.html` + `src/renderer/**/*.{js,jsx}`.

## Imported components (owned by other agents, not created here)

- `components/DownloadDialog.jsx` — `{video, onStart, onClose}`.
  `onStart` is called with whatever selection the dialog produces (string
  format id, or `{formatId, format, ...}` object, or nothing); App resolves
  it defensively and falls back to `settings.defaultQuality` /
  `settings.defaultFormat`.
- `components/DownloadManager.jsx` — `{jobs, onRetry, onOpenFolder,
  onCancel, onPause, onResume}`.
- `components/ShieldButton.jsx` — `{count, whitelisted,
  onToggleWhitelist}`.
- `components/ReaderView.jsx` — `{article, onClose, fontSize, theme,
  onFontSize, onTheme}`.
- `components/ExtensionManager.jsx` — `{extensions, onToggle, onRemove,
  onLoadUnpacked, onInstallFromStore}`.

Note: at the time this module was written, `DownloadDialog.jsx` and
`DownloadManager.jsx` had landed and were verified against (see below);
`ShieldButton.jsx`, `ReaderView.jsx` and `ExtensionManager.jsx` had not
yet been delivered by the adblock/reader/extensions agent. The imports
above follow ARCHITECTURE.md exactly; the renderer will not bundle until
those three files land.

Verified against the delivered components (2026-11-20):
- `DownloadDialog` calls `onStart({formatId, quality, format, outDir})`;
  `formatId` may be `undefined` when no format list loaded, in which case
  App passes `quality` as the format id and the downloader resolves it.
  App also honours the dialog's `outDir`.
- `DownloadManager` callbacks receive the **job id** (string), not the job
  object: `onPause(id)`, `onResume(id)`, `onCancel(id)`, `onRetry(id)`,
  `onOpenFolder(id)`; jobs carry `id, status, percent, duration,
  thumbnail, title, filename, url, quality, format, speed, eta, error`.
  App wires them accordingly.

## Tabs, lazy-load and suspension

- Tab state: `{id, url, title, favicon, loading, canGoBack, canGoForward,
  blockedCount, whitelisted, activated, suspended}`.
- A tab's `<webview>` is created only on first activation (`activated`),
  with `src` set imperatively on mount — never `about:blank`.
- Inactive webviews stay mounted but hidden (`display:none` wrapper) so
  their navigation state survives tab switches.
- Suspension: a 30 s interval checks inactive, activated tabs against
  `settings.suspendInactiveTabsMinutes` (0 = never). A suspended tab's
  webview element is unmounted; only `{id, url, title, favicon}` state is
  kept. Re-activating the tab remounts a fresh webview at the stored URL.
- `new-window` events are intercepted and opened as new tabs.
- History is appended on `did-finish-load` (http(s) only, consecutive
  same-URL deduped, capped at 1000, newest first) and persisted via
  `lb.store.set('history', …)`.
- Ctrl+T opens a tab, Ctrl+W closes the active tab.

## Preload / Reader — contract deviation (documented)

ARCHITECTURE.md says each webview loads **two** preload files
(`src/preload/video-detect.js` AND `src/preload/reader.js`). A
`<webview>` accepts only **one** `preload` attribute, so both cannot be
set that way. Resolution implemented here:

1. The webview's `preload` attribute is `src/preload/video-detect.js`
   (the downloader agent's detector, which drives `video-detected` /
   `download-link` via `sendToHost`).
2. Reader extraction is attempted in this order:
   a. Primary (per ARCHITECTURE.md): `webview.executeJavaScript(
      'window.__LB_READER__ ? window.__LB_READER__.extract() : null')`.
      This works if the reader agent / main process wires `reader.js`
      into the webview (e.g. via `session.setPreloads` or a combined
      preload loader owned by the main agent).
   b. Fallback (task assumption): `lb.reader.extract(tabId)` — a
      main-process IPC assumed to exist, implemented by the
      adblock/reader agent. It is only called if the in-page
      `__LB_READER__` path returns nothing, and only if the function
      exists on `window.lb`. **Verified 2026-11-20: `lb.reader` is NOT
      exposed by the delivered `src/preload/main-preload.js`, and
      `src/preload/reader.js` does not exist yet** (`src/reader/` is
      empty), so today neither reader path can succeed — the toast
      "Reader not available on this page" is the correct behaviour until
      the reader agent delivers. No code change is needed on the
      renderer side when it lands.
   c. If both return null, a toast says "Reader not available on this page".
3. If the core agent prefers, it may instead make `video-detect.js`
   load `reader.js` (or provide an absolute preload path via an
   optional `window.lb.paths.videoDetectPreload`); the renderer reads
   that override when present and otherwise uses the relative path above.

## IPC assumptions (all guarded — UI renders even without window.lb)

- `lb.store.get/set`, `lb.settings.get/set` — awaited; non-promise
  returns also work.
- `lb.dl.start/list/pause/resume/cancel/retry/openFolder`, `lb.dl.onProgress(cb)`
  — progress merges `{percent, speed, eta, status, filename}` into jobs;
  jobs persist to the `downloads` store key.
- `lb.adblock.getCount(tabId)` (polled on navigation) and
  `lb.adblock.toggleWhitelist(url)`; `lb:adblock-update` is consumed via
  `lb.adblock.onUpdate(cb)` if present, otherwise a `window`
  `lb:adblock-update` event.
- `lb.ext.list/enable/disable/remove/loadUnpacked/openStore` — extensions
  list refreshes when the Settings page opens.
- `lb.nav.*` is only a fallback; navigation normally uses webview methods
  directly (`loadURL`, `goBack`, `goForward`, `reload`, `stop`). Verified
  against the delivered `main-preload.js`: `lb.nav.goBack/goForward/reload/
  goHome` dispatch a window `lb:nav` CustomEvent, and App listens for it
  and performs the matching webview method; `lb.nav.onOpenInTab(cb)` is
  subscribed so main can ask the renderer to open a URL in a new tab.
- `lb.shell.showItemInFolder(path)` is a fallback for opening a job's folder.

## Verification

Each `.jsx` file was syntax-checked with esbuild
(`npx --yes esbuild --jsx=automatic --outfile=/dev/null <file>`).
No `npm install` was run and no file outside `src/renderer/**`,
`tailwind.config.js`, `postcss.config.js` was touched.
