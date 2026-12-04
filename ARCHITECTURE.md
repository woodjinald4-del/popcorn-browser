# PopCorn Browser — Architecture Contract (READ FIRST)

Project root: `~/workspace/lightbrowser-linux/`
Stack: Electron + Chromium, React 18 + Vite + Tailwind CSS renderer, Node.js backend,
electron-builder → Linux .AppImage + .deb (x64) + Windows NSIS Setup + portable exe.

## v0.3.0 (2026-12-04) — what changed vs v0.2.1
- **Chrome extensions are GONE.** `electron-chrome-extensions` and
  `electron-chrome-web-store` are removed from package.json; `src/extensions/`
  is a retired archive (not loaded, not packed). Extensions are PopCorn-only:
  `src/popcorn-extensions/` loads `popcorn.json` folders and REFUSES any folder
  containing Chrome's `manifest.json`. See `POPCORN-EXTENSIONS.md`.
- **PopCorn Profiles** (`src/main/profiles.js`): each profile has its own
  session partition (`persist:main` for Default, `persist:profile-<id>` for
  others), cookie jar, storage and password vault. Sessions are permanent
  (`persist:`). Main broadcasts `lb:profiles-changed` on every mutation so
  all windows stay in sync.
- **Encrypted password vault** (`src/passwords/vault.js`): safeStorage
  keychain preferred, AES-256-GCM + scrypt fallback; one vault file per
  profile (`passwords.json`, `passwords-<id>.json`); never plaintext.
  Sync is NOT built (needs a server) — see README honest limits.
- **Private windows**: in-memory `private` partition, `?private=1`, violet
  badge, no history/cookies saved.
- **Find in page** (Ctrl+F, `webview.findInPage`), **search bar by default**
  (Ctrl+K) with 7 built-in engines + custom `%s` engines, **PopCorn Seed**
  (tab suspension + memory indicator, see `SEED.md`), **flat design**
  (amber `#F59E0B` accent, see `POPCORN-DESIGN.md`).
- `sandbox: true` is still set on the main window (main.js) but is NO LONGER
  required by anything — the ECE requirement died with the Chrome system.
- Build `files` now include `src/passwords/**` + `src/popcorn-extensions/**`
  and exclude `src/extensions/**`. Windows: NSIS guided installer
  (`oneClick: false`) + portable exe. Tests: `npm test` (vault 14, extensions
  16, lb.js 24).

## File ownership (do NOT write files owned by another agent)
- **Core agent**: `package.json`, `vite.config.js`, `electron-builder` config (inside
  package.json `build` field), `index.html` (renderer entry), `src/main/**`,
  `src/preload/main-preload.js`, `install.sh`, `README.md`, `.gitignore`.
- **Renderer agent**: `src/renderer/**`, `tailwind.config.js`, `postcss.config.js`.
  Must import (not create) these components owned by other agents:
  `src/renderer/components/DownloadDialog.jsx` (props: `video`, `onStart`, `onClose`),
  `src/renderer/components/DownloadManager.jsx` (props: `jobs`, `onRetry`, `onOpenFolder`, `onCancel`, `onPause`, `onResume`),
  `src/renderer/components/ShieldButton.jsx` (props: `count`, `whitelisted`, `onToggleWhitelist`),
  `src/renderer/components/ReaderView.jsx` (props: `article`, `onClose`, `fontSize`, `theme`, `onFontSize`, `onTheme`),
  `src/renderer/components/ExtensionManager.jsx` (props: `extensions`, `onToggle`, `onRemove`, `onLoadUnpacked`, `onInstallFromStore`).
- **Downloader agent**: `src/downloader/**`, `src/preload/video-detect.js`,
  `src/renderer/components/DownloadDialog.jsx`, `src/renderer/components/DownloadManager.jsx`.
- **Adblock/Reader/Extensions agent**: `src/adblock/**`, `src/reader/**`,
  `src/popcorn-extensions/**`, `src/preload/reader.js`,
  `src/renderer/components/ShieldButton.jsx`, `src/renderer/components/ReaderView.jsx`,
  `src/renderer/components/ExtensionManager.jsx`.
  (`src/extensions/**` is RETIRED in v0.3.0 — archive only, do not revive it.)
- **Passwords agent (v0.3.0)**: `src/passwords/**`, `src/preload/login-detect.js`.
- **Profiles agent (v0.3.0)**: `src/main/profiles.js`, `src/renderer/components/ProfileSwitcher.jsx`.

## Rules for ALL agents
- Real working code only. NO placeholders, NO stubs, NO TODOs, NO fake data.
- Do NOT run `npm install` and do NOT edit `package.json` (except the core agent).
  Each non-core agent writes `DEPS.md` in its module folder listing the exact npm
  dependencies it needs (name + version range) and a `MODULE.md` describing what it
  built, its public API, and integration notes.
- Do NOT claim measured numbers you did not measure (no "<300MB RAM", no "<2s
  startup", no "blocks 100% of ads"). Design targets are targets, not claims.
- Use plain JavaScript (CommonJS) in `src/main`, `src/downloader`, `src/adblock`,
  `src/extensions`, `src/reader`, `src/preload`. React components are `.jsx`.
- Verify your own JS with `node --check` (plain JS) and JSX with esbuild if
  available (`npx --yes esbuild --jsx=automatic --outfile=/dev/null <file>`).
- Write files ONLY under `~/workspace/lightbrowser-linux/`. Never upload anything.

## Data store (main process, src/main/store.js — core agent owns it)
Plain JSON files under `app.getPath('userData')`, one file per key, accessed from the
renderer ONLY through IPC (never direct fs from renderer):
- `bookmarks` — array of `{id, url, title, createdAt}`
- `history` — array of `{id, url, title, visitedAt}` (cap 1000, newest first)
- `settings` — object, see Settings schema below
- `downloads` — array of download job records (see Downloader section)

Generic IPC (contextBridge in `src/preload/main-preload.js`, exposed as `window.lb`):
- `lb.store.get(key)` → value; `lb.store.set(key, value)` → ok
- `lb.settings.get()` / `lb.settings.set(patch)` — merged into `settings` key.

Settings schema (defaults):
```js
{
  homePage: 'https://duckduckgo.com',
  searchEngine: 'duckduckgo',           // duckduckgo | google | bing | brave | yahoo | ecosia | qwant | custom:<id>
  customSearchEngines: [],              // [{ id, name, url }] — url contains %s
  darkMode: true,
  downloadDir: '',                       // '' = OS default Downloads folder
  defaultQuality: 'best',               // best | 1080p | 720p | 480p | 360p | 144p
  defaultFormat: 'mp4',                 // mp4 | mp3 | webm
  adblockEnabled: true,
  readerFontSize: 18,
  readerTheme: 'dark',                  // light | dark | sepia
  suspendInactiveTabsMinutes: 5,
  profiles: [{ id: 'default', name: 'Default', color: '#F59E0B' }],
  activeProfileId: 'default'
}
```
Vault files are NOT in the store: `passwords.json` / `passwords-<id>.json`
under `userData`, one per profile (see `src/passwords/vault.js`).

## Tabs (renderer agent owns the tab model)
- Each tab is an Electron `<webview>` with a per-profile partition —
  `persist:main` for the Default profile, `persist:profile-<id>` for other
  profiles (`src/main/profiles.js` `partitionFor`, mirrored in
  `src/renderer/lib/lb.js` `partitionForProfile`) — `preload` file: the
  single generated `src/preload/webview-preload.js` (a webview accepts only
  ONE preload; see "Preload scripts" below), `allowpopups`,
  `nodeintegration="false"`.
- **A webview's partition is fixed at mount and can never change.** The
  first tab is therefore created only AFTER the saved active profile is
  known (App.jsx initial-load effect awaits settings + profiles first).
  Creating it as 'default' and remapping later left a relaunched
  Work-profile tab stuck on `persist:main` with the Default cookie jar.
- Private windows (`?private=1`) use the in-memory `private` partition
  (no `persist:` — nothing survives the window closing) and never show the
  profile switcher.
- Lazy-load: create the webview with `src` only when the tab is first activated.
- Suspend: after `settings.suspendInactiveTabsMinutes` of inactivity, discard the
  webview element (keep `{id, url, title, favicon}` in state) and recreate it on
  re-activation. Do NOT use `about:blank` (it loses scroll/history state silently).
- Tab state shape: `{id, url, title, favicon, loading, canGoBack, canGoForward, blockedCount, whitelisted}`.

## Preload scripts
- `src/preload/main-preload.js` (core agent): contextBridge exposing ONLY `window.lb`
  (see IPC below). `contextIsolation: true`, `sandbox: true` (retained from
  v0.2.1 but NO LONGER required by anything since electron-chrome-extensions
  was removed in v0.3.0), `nodeIntegration: false` in the main window. The sandboxed
  preload cannot `require('path')`; it gets the webview preload path from
  main via the synchronous `lb:get-preload-paths` IPC instead. The main
  window must be launched with `--no-sandbox` when running as root.
- `src/preload/webview-preload.js` (GENERATED by `scripts/build-preload.js`
  from `src/preload/video-detect.js` + Mozilla Readability + `src/preload/reader.js`
  + `src/preload/login-detect.js` (v0.3.0 §4: login-form detection + autofill)
  + `src/preload/popcorn-api.js` (v0.3.0 §5: the `window.popcorn` shim, injected
  into the page's main world as a `<script>` at document-start — the preload's
  isolated world cannot set page globals directly);
  see "Integration corrections" below for why it must be generated).
  `src/preload/video-detect.js` (downloader agent): runs in every webview. Uses
  `ipcRenderer.sendToHost(...)` — the renderer listens via webview `ipc-message`.
  Channels: `video-detected` `{url, pageUrl, title, duration, thumbnail, source, qualities?}`,
  `download-link` `{url, filename}`.
- `src/preload/reader.js` (adblock/reader agent): exposes `window.__LB_READER__ = { extract() }`
  returning `{title, byline, contentHtml, textContent}` or `null`. Must bundle
  Mozilla Readability so it works with no network. Renderer calls it with
  `webview.executeJavaScript('window.__LB_READER__.extract()')`. The API is
  exposed via `contextBridge.exposeInMainWorld` (a plain `window.__LB_READER__`
  assignment is invisible from the page world — see "Integration corrections").

## IPC contract (main ↔ renderer, via window.lb)
Main exposes (core agent wires these in `src/main/main.js` / `src/main/ipc.js`):
- `lb.nav.goBack(tabId)`, `lb.nav.goForward(tabId)`, `lb.nav.reload(tabId)`,
  `lb.nav.goHome(tabId)` — implemented in renderer via webview methods where
  possible; keep these as renderer-side helpers if simpler, but the functions
  must exist on `window.lb.nav`.
- Downloader (downloader agent implements `src/downloader/manager.js`, main wires it):
  - `lb.dl.getFormats(url)` → `{formats: [{id, quality, ext, size, filesizeApprox, vcodec, acodec}], title, thumbnail, duration}` (via yt-dlp `-J`)
  - `lb.dl.start({url, formatId, format, outDir, filename})` → `jobId`
  - `lb.dl.pause(jobId)`, `lb.dl.resume(jobId)`, `lb.dl.cancel(jobId)`,
    `lb.dl.retry(jobId)`, `lb.dl.openFolder(jobId)`, `lb.dl.list()` → jobs
  - Main pushes `lb:dl-progress` `{jobId, percent, speed, eta, status, filename}` —
    renderer subscribes via `lb.dl.onProgress(cb)`.
- Adblock (adblock agent implements `src/adblock/index.js`, main wires it):
  - `lb.adblock.getCount(tabId)` → `{blocked, trackers}`
  - `lb.adblock.toggleWhitelist(url)` → `whitelisted: boolean`
  - Main pushes `lb:adblock-update` `{tabId, blocked, trackers}`.
- Extensions (PopCorn-only since v0.3.0 — see POPCORN-EXTENSIONS.md):
  - `lb.ext.list()` → `{ ok, extensions: [{id, name, version, enabled, permissions}], refused: [{id, reason}], dir }`
  - `lb.ext.enable(id)`, `lb.ext.disable(id)`, `lb.ext.remove(id)`,
    `lb.ext.loadUnpacked()` → opens folder dialog, copies into the managed
    `popcorn-extensions/` dir (never references the source folder in place)
  - `lb.ext.openFolder()` → opens the managed extensions folder.
  - NO Chrome Web Store, NO `session.loadExtension`, NO `manifest.json`:
    any folder containing `manifest.json` is REFUSED even with a valid
    `popcorn.json` next to it.
  - Content scripts inject on webview `did-finish-load`
    (`setupWebContentsCreated` in main.js, registered ONCE) via
    `executeJavaScript`; `window.popcorn` API calls round-trip through the
    webview preload (`popcorn-api` IPC) and main answers the exact guest
    webContents.
- Profiles (v0.3.0): `lb.profiles.list()` → `{ profiles, activeProfileId }`,
  `lb.profiles.create(name)`, `lb.profiles.rename(id, name)`,
  `lb.profiles.switchTo(id)`, `lb.profiles.delete(id)` (clears the
  partition + vault file first; Default cannot be deleted). Main broadcasts
  `lb:profiles-changed` (snapshot) on every mutation; the renderer
  subscribes via `lb.profiles.onChange` and refreshes its list (state-only
  — it never calls `switchTo` from the listener, that would loop).
- Password vault (v0.3.0): `lb.vault.status(profileId)`,
  `lb.vault.list(profileId)`, `lb.vault.save(profileId, entry)`,
  `lb.vault.delete(profileId, id)`, `lb.vault.getForOrigin(profileId, origin)`.
  Profile id `'private'` is refused. Passwords never appear in logs.
- Private windows (v0.3.0): `lb.app.newPrivateWindow()`;
  `lb.app.getMemoryInfo()` → process memory for the Seed indicator.
- Reader: primary path is the main-process IPC `lb.reader.extract(tabId)`
  (`src/reader/index.js`, injects Readability into the page); the preload
  `window.__LB_READER__` is the fallback + TTS via `window.speechSynthesis`
  in the renderer.
- `lb.shell.openPath(path)`, `lb.shell.showItemInFolder(path)`.

## Downloader details (downloader agent)
- `src/downloader/yt-dlp.js`: find the yt-dlp binary (PATH, `~/.local/bin/yt-dlp`,
  `/usr/local/bin/yt-dlp`, bundled `./resources/yt-dlp`); run with `--dump-json` for
  formats, `--newline --progress` + `--progress-template` for progress parsing;
  spawn, parse JSON progress lines, support pause (SIGSTOP/SIGCONT on the child
  process), resume (re-spawn with `--continue` is NOT reliable for yt-dlp partial
  files — implement pause via SIGSTOP and resume via SIGCONT; cancel via SIGKILL
  and delete partial files), merge via ffmpeg (`ffmpeg-static` package, fallback
  to system `ffmpeg` in PATH).
- Formats offered to the user: 144p, 360p, 720p, 1080p, 4K, Best; formats MP4 /
  MP3 / WEBM. For MP3 use yt-dlp `--extract-audio --audio-format mp3`.
- Quality selection: map to yt-dlp format strings, e.g. Best =
  `bv*+ba/b`, 1080p = `bv*[height<=1080]+ba/b[height<=1080]`, etc.
- Queue: sequential downloads (max 2 concurrent), history persisted in `downloads`
  store key with status `queued|downloading|paused|done|failed|cancelled`.
- Detection (preload): MutationObserver + `video` tag scan, `src`/`<source>`/blob
  URLs, `performance` resource entries for `.m3u8`/`.mp4`; inject a floating
  semi-transparent button positioned over each video (top-right, visible on hover);
  clicking it sends `video-detected` with the video's info. Also intercept clicks
  on `<a>` whose href ends with `.mp4|.mp3|.zip|.apk|.exe|.pdf|.AppImage` (and
  `download` attribute links) → `sendToHost('download-link', ...)` and
  `preventDefault()`. Main also intercepts `session.on('will-download')` to route
  navigation-triggered downloads into the manager instead of Chromium's default.

## Adblock details (adblock agent)
- Use `@ghostery/adblocker-electron` (NOT `@cliqz/adblocker-electron`, which is
  unmaintained since 2024-10-16) with `ElectronBlocker.fromPrebuiltAdsAndTracking(fetch)`.
  There is no `enableBlockingInSession()` — blocking is a counting
  `onBeforeRequest` wrapper that calls `blocker.match()` (Electron allows only
  one `onBeforeRequest` listener). The prebuilt ads+tracking lists cover
  EasyList/EasyPrivacy; extra lists are merged with `updateFromDiff`.
- Load EasyList + EasyPrivacy + uBlock-style filters (the library's prebuilt
  ads+tracking lists cover EasyList/EasyPrivacy; add extra lists if the API allows).
- Block popups/popunders: `webContents.setWindowOpenHandler` denying `window.open`
  unless user gesture + same-origin; treat `target=_blank` popup spam via the
  filter engine. Count blocks per webContents via the engine's `onBlocked` hook.
- Whitelist: per-host, stored in `settings.adblockWhitelist` (array of hostnames);
  when whitelisted, disable blocking for that session's requests to that host.
- README honesty note (adblock agent writes it into README section — core agent
  merges): no adblocker blocks 100% of ads; YouTube ads are a moving target.

## Extensions details (PopCorn-only since v0.3.0)
- Chrome extensions are REMOVED: `electron-chrome-extensions` and
  `electron-chrome-web-store` are gone from package.json and `src/extensions/`
  is a retired archive. Do not revive the Chrome path — it pulled in a
  second extension runtime, a Web Store dependency and the `sandbox: true`
  requirement for no benefit to this browser. Full rationale + the
  `popcorn.json` format + the `window.popcorn` API live in
  `POPCORN-EXTENSIONS.md` (read it before touching this code).
- Loader (`src/popcorn-extensions/index.js`): scans the managed
  `<userData>/popcorn-extensions/` dir; validates `popcorn.json` (id must
  match the folder name, version `x.y.z`, permissions only `storage`/`tabs`,
  content-script paths must be safe relative paths); refuses any folder
  containing Chrome's `manifest.json`; `loadUnpacked` copies the folder
  into the managed dir. Content scripts inject at `document_idle` for
  enabled extensions whose `matches` globs match the URL. Storage is
  per-extension JSON (`popcorn-extensions-data/<id>.json`, NOT encrypted).
  No background pages / service workers in v0.3.0; no access to history,
  tabs (beyond `popcorn.tabs.create`), or the vault.
- Manager UI lists extensions with name/version/enabled/permissions plus a
  refused-folders section with reasons; enable/disable persists under the
  `popcornExtensionsState` store key.
- Demo extension: `demo-extensions/seed-chip/` (🌱 chip + visit counter via
  `popcorn.storage.local`). NOTE: a content script's own `/* */` comment
  must not contain the literal sequence `*/` (the demo's header once did —
  inside the glob `*://*/*` — and the whole file failed to parse).

## Reader details (adblock/reader agent)
- `@mozilla/readability` + `jsdom`-free approach: run Readability inside the page
  (preload has DOM access). `extract()` clones the document, runs Readability,
  returns cleaned HTML. Renderer shows it in an overlay with font-size control,
  light/dark/sepia themes, and TTS via `speechSynthesis` (chunk long text).

## Performance flags (core agent, src/main/main.js)
- `app.commandLine.appendSwitch` (only safe, real switches): `disable-features`
  `Translate,MediaRouter,OptimizationHints` etc.; `disable-background-networking`
  is too aggressive for a browser — do NOT use it. Use: `js-flags` max-old-space
  is NOT set globally; set `disable-features: 'AudioServiceOutOfProcess'` only if
  verified safe. Keep the list small and commented. No telemetry: `disable-features`
  `ChromeWhatsNew,InterestFeedContentSuggestions` where valid; do not invent switches.
- `session.setPreloads` / default session: `partition="persist:main"`.
- App startup: create window immediately, load renderer, defer extension/adblock
  init until after first paint where possible.

## Build (core agent)
- `package.json` scripts: `dev` (vite dev + electron), `build` (vite build),
  `build:linux` (vite build + electron-builder `--linux AppImage deb`),
  `build:win` (vite build + electron-builder `--win nsis portable`),
  `test` (node unit tests: vault + popcorn-extensions + lb.js).
- electron-builder: `appId: "com.popcorn.browser"`, `productName: "PopCorn Browser"`,
  `files: ["dist/**", "src/main/**", "src/preload/**", "src/downloader/**",
  "src/adblock/**", "src/passwords/**", "src/popcorn-extensions/**",
  "src/reader/**", "package.json"]`
  (the feature dirs MUST be listed — omitting them packages an app that
  crashes on startup because main.js requires them; `src/extensions/**` is
  deliberately EXCLUDED since v0.3.0), linux targets AppImage +
  deb, Windows targets NSIS (guided installer, `oneClick: false`) + portable,
  category Utility. The `.deb` needs `homepage` + `author.email`
  (maintainer) in package.json. Windows builds are unsigned (SmartScreen warns).
- `install.sh`: detect distro (apt/dnf/pacman), install `ffmpeg` + `yt-dlp`
  (package manager first, else `pip install yt-dlp` or direct binary download to
  `/usr/local/bin`), plus `npm install` hint. Must be idempotent and print what it did.
- README.md: install/run instructions for Ubuntu/Debian/Fedora/Arch, features,
  honest limits (extensions MV3 limits, adblock not 100%, YouTube ads moving target,
  performance targets are targets, not measured results).

## Integration corrections (verified 2026-11-20 — these override the contract above where they conflict)

### Webview preload sandbox (the big one)
- A `<webview>` accepts only ONE `preload` attribute, and the value must be a
  `file:` URL (`lb:get-preload-paths` returns `file://` URLs via `pathToFileURL`).
- The webview preload runs in Electron's sandboxed preload context. Verified at
  runtime on Electron 44.11.5: `require` exists but can ONLY resolve the
  `electron` module. `require('./video-detect.js')`, `require('fs')`,
  `require('path')`, `require('@mozilla/readability')` all fail with
  "module not found"; `__dirname`/`__filename` are undefined;
  `require.resolve` is not a function; `process.cwd` is not a function.
- Consequence: the combined preload MUST be a single self-contained file.
  `scripts/build-preload.js` generates `src/preload/webview-preload.js` by
  inlining `src/preload/video-detect.js` (verbatim — its only require is
  `electron`), Mozilla Readability's `Readability.js` (verbatim — one
  top-level `function Readability`, no other top-level declarations), and
  `src/preload/reader.js` with its `require('@mozilla/readability')` block
  stripped. It runs via the `predev` / `prebuild` / `prebuild:linux` npm hooks.
  Never hand-edit the generated file; edit the three sources instead.
- The preload runs in an isolated JavaScript world: a plain
  `window.__LB_READER__ = …` assignment is invisible from the page world
  (verified: `executeJavaScript` in the page saw `typeof window.__LB_READER__`
  as `undefined`). The DOM is shared, so video-detect's buttons work, but JS
  globals must cross via `contextBridge.exposeInMainWorld('__LB_READER__', …)`.
- The webview `preload` attribute must be set before the first navigation;
  React sets it as a JSX prop and `src` is set later via `setAttribute` in an
  effect — that ordering is load-bearing.

### Renderer bugs fixed during integration (do not reintroduce)
- TDZ crash: the `lb:nav` effect listed `[createTab, selectTab]` as deps, but
  those `const`s are declared later in the component — the dep array is
  evaluated at render time, before the consts initialise. Deps are
  intentionally `[]` (both are stable `useCallback`s); see the comment in App.jsx.
- First tab must start with `activated: true`, otherwise its webview never
  mounts and startup shows a black content area.
- Download-history wipe: the "persist jobs" effect wrote `[]` to the store on
  mount before the async restore finished, and `setJobs(listed)` from the
  in-memory-only manager overwrote restored jobs. Fixed with a hydration
  guard (`jobsHydratedRef`) + merge-by-id instead of replace (same fix in
  `refreshJobs`). The `lb:dl-progress` handler also adds jobs it has never
  seen (jobs started outside the UI flow), and `startDownload` replaces by id
  instead of prepending (a progress event can arrive before its await resolves).

### Main-process adapters
- Each feature module's real exports differ from what main/ipc expect; the
  adapters in `src/main/main.js` (`loadDownloader`, `loadAdblock`,
  `loadPopcornExtensions`) translate names. If a module changes its exports, update
  the adapter, not the callers.
- PopCorn extensions: `lb:ext-*` IPC calls are served by the loader module
  directly (no async init gate — the v0.2.1 gate belonged to the retired
  Chrome system).
- Adblock counts are keyed by webContents id, NOT renderer tab id; App.jsx
  maps between them (`webContentsIdOfTab`, `webviewsRef`). Adblock stays on
  the MAIN session only (the module keeps a single global session) — profile
  sessions and private windows get no adblocking in v0.3.0 (documented limit).
- `sandbox: true` on the main window is RETAINED from v0.2.1 but is no longer
  required by anything since electron-chrome-extensions was removed.
- Running as root requires `--no-sandbox` (Electron fatal otherwise); the app
  does not add it itself.

### v0.3.0 corrections (verified 2026-12-04 — do not reintroduce)
- **Impure setTabs updater (closeTab):** the old `closeTab` called
  `createTab()` — which itself calls `setTabs` — INSIDE a `setTabs`
  updater, plus `setActiveTabId` inside it. The nested update duplicated
  the tab list (`[tab, tab]`, same id) and left 0 webviews. Rule: NEVER call
  setState inside a setState updater. `closeTab` now computes from
  `tabsRef.current` outside any updater; tab objects come from the pure
  `makeTab()` factory.
- **First-tab partition (restart):** the first tab was created as
  'default' and remapped to the saved active profile after the async
  settings load — but a mounted webview never changes partition, so a
  relaunched Work tab stayed on `persist:main` with Default's cookies.
  The first tab is now created AFTER settings + profiles load, with the
  correct profileId from the start.
- **Stale profile switcher:** a profile created via IPC (or in another
  window) was invisible in the switcher until restart — React state was
  only set at startup / by the App's own create handler. Main now
  broadcasts `lb:profiles-changed` on every profile mutation and the App
  follows it (state-only listener, never calls `switchTo`).
- **Demo content-script syntax:** `demo-extensions/seed-chip/content.js`
  had `*://*/*` inside a `/* */` header comment; the `*/` closed the
  comment and the whole file failed to parse on injection. Content-script
  sources must be valid JS on their own (`node --check`).
- **`setupWebContentsCreated` must register ONCE** (main.js): it was first
  inside `setupSession`, which runs per profile and would have injected
  each content script once per session.
- **Preload template literals:** `scripts/build-preload.js` inlines sources
  inside a template literal — a backtick inside an inlined comment broke
  the build script once. Inlined sources must not contain backticks.
- **TDZ (again):** the Settings-view effect listed `refreshVault` in its
  dep array before `refreshVault` was declared. Dep arrays evaluate in
  order at render; keep effects' deps to already-declared consts or [].

### Packaging
- The `files` whitelist MUST include all feature dirs (see Build above);
  the first packaged build omitted them and the app would have crashed on
  launch. Always verify the asar contents after `build:linux`
  (`node -e "require('@electron/asar').listPackage(...)"`).
- `.deb` requires `homepage` + `author.email` (maintainer) in package.json.
- AppImages need FUSE (`libfuse.so.2` + `/dev/fuse`) to mount; in a VM without
  `/dev/fuse`, verify the packaged app by extraction (`--appimage-extract`).
- `/tmp` on this VM is a 512 MB tmpfs: fpm's staging during the `.deb` build
  needs ~500 MB free there. Keep large extracts out of `/tmp`.
