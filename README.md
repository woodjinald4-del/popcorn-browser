# PopCorn Browser

A fast, lightweight Linux web browser built with **Electron + Chromium**, **React 18 + Vite + Tailwind CSS**.

PopCorn Browser is a real browser, not a demo shell: tabbed browsing with `<webview>` tabs, bookmarks and history, a built-in ad/tracker blocker, a video downloader (yt-dlp + ffmpeg), a reader view, PopCorn-only extensions (`popcorn.json` — Chrome extensions are NOT loaded), an encrypted password manager, PopCorn Profiles (several accounts at once, permanent sessions), private windows, find-in-page, and the PopCorn Seed sleep system. See `SEED.md`, `POPCORN-EXTENSIONS.md` and `POPCORN-DESIGN.md` for the v0.3.0 concepts.

## Features

- **Tabbed browsing** — each tab is an isolated `<webview>` on its profile's session partition (`persist:main` for Default, `persist:profile-<id>` for other profiles); inactive tabs are suspended after a configurable idle time and restored on re-activation (PopCorn Seed).
- **PopCorn Profiles** — several accounts at once (Google in one profile, Yahoo in another), each with its own cookie jar, storage and password vault. Sessions are permanent: a signed-in account survives closing the app, restarting it, and updating it. Switch from the toolbar; the active profile is shown with a colour dot.
- **Private mode** — a private window (`🕶 Private`, violet badge) runs on an in-memory session: no history or cookies are saved after it closes.
- **Encrypted password manager** — login forms are detected, a save offer appears, and saved passwords autofill. The vault is encrypted (OS keychain via safeStorage where available, AES-256-GCM + scrypt fallback); nothing is stored in plaintext. One vault per profile; managed in Settings → Passwords. Sync is NOT built (it needs a server) — see [Honest limits](#honest-limits).
- **Find in page** — Ctrl+F bar with highlight, next/previous and a result count.
- **Search bar by default** — always-visible search bar (Ctrl+K) plus a configurable engine in Settings: Google, Bing, DuckDuckGo, Brave, Yahoo, Ecosia, Qwant, and custom engines (name + URL with `%s`). The address bar searches non-URL text with the configured engine.
- **PopCorn Seed** — the sleep/wake system: inactive tabs sleep like seeds and wake on click; the 🌱 indicator shows how many tabs are sleeping and an estimated amount of memory saved, with a "sleep now" button. See `SEED.md`.
- **Bookmarks & history** — stored locally as JSON in the app's user-data folder, history capped at 1000 entries.
- **Ad & tracker blocking** — `@ghostery/adblocker-electron` (EasyList + EasyPrivacy prebuilt lists; the `@cliqz` package is unmaintained and is NOT used), with a per-site whitelist and a per-tab blocked counter. Verified: the downloaded engine blocks `adsbygoogle.js`, `google-analytics.com/analytics.js`, DoubleClick `gpt.js`/`dc.js` and Facebook `fbevents.js`, and allows benign scripts (see [Honest limits](#honest-limits)). Runs on the main (Default) session only in v0.3.0.
- **Video downloader** — detects videos on the page, lists available formats/qualities via yt-dlp, downloads with pause / resume / cancel / retry, and merges with ffmpeg. Queue of up to 2 concurrent downloads.
- **Reader view** — Mozilla Readability extracts the article text; light / dark / sepia themes, adjustable font size, and text-to-speech.
- **PopCorn extensions** — PopCorn-only extensions (`popcorn.json` + `window.popcorn` API: `storage.local`, `tabs.create`). Load unpacked folders from Settings → Extensions. Chrome `manifest.json` extensions are REFUSED, and the Chrome Web Store path is removed. A demo extension lives in `demo-extensions/seed-chip/`. See `POPCORN-EXTENSIONS.md` and [docs/CREATE-EXTENSION.md](docs/CREATE-EXTENSION.md) (complete guide to writing your own extension) and [Honest limits](#honest-limits).
- **Flat, natural, modern design** — amber `#F59E0B` accent, pill address bar, system-ui type. See `POPCORN-DESIGN.md`. Web pages render exactly as Chromium renders them; only the browser chrome is redesigned.
- **Dark-first UI** — the whole chrome is dark; the window opens on a dark background so there is no white flash at startup.
- **Privacy by default** — no telemetry, no crash reporter, no auto-updater, no account. Your data stays in local JSON files.

## Install & run

### 1. System dependencies

`ffmpeg` and `yt-dlp` are required for video downloads. The installer script detects your distro and installs them (package manager first, with fallbacks):

```bash
./install.sh
```

It is idempotent — already-installed tools are skipped. Supported distros:

| Distro | Package manager |
| ------ | --------------- |
| Ubuntu / Debian | `apt` |
| Fedora / RHEL / CentOS | `dnf` |
| Arch Linux | `pacman` |

If the package manager cannot provide a tool, `install.sh` falls back to `pip`/`pipx` for yt-dlp (or a direct binary download to `/usr/local/bin/yt-dlp`) and prints instructions for a static ffmpeg build.

### 2. Node dependencies

```bash
npm install
```

Requires Node.js 20.19+ or 22.12+ (Vite 8 requirement).

### 3. Run in development

```bash
npm run dev
```

Starts the Vite dev server (http://localhost:5173) and Electron together.

### 4. Build for Linux

```bash
npm run build
npm run build:linux
```

`npm run build` produces the renderer bundle in `dist/renderer/`. `npm run build:linux` additionally packages an **AppImage** and a **.deb** into `release/` (electron-builder, x64).

### 5. Build for Windows

```bash
npm run build:win
```

Packages a guided **NSIS Setup** installer plus a portable exe into `release/` (built via Wine on Linux, as v0.2.1 was). The Windows builds are **unsigned** — Windows SmartScreen will warn on first run.

To run the packaged app:

```bash
# AppImage
./release/PopCorn-*.AppImage

# .deb — use apt, NOT plain dpkg -i (see Troubleshooting below)
sudo apt install ./release/popcorn_*.deb
popcorn-browser
```

## Troubleshooting — the app won't open

If double-clicking the icon (or running the command) does nothing — no window, no error dialog — run it from a terminal first; the terminal shows the real error:

```bash
# AppImage
./release/PopCorn-0.1.0.AppImage
# .deb install
popcorn-browser
```

The three causes seen so far, in order of likelihood:

### 1. AppImage: FUSE is missing (`dlopen(): error loading libfuse.so.2`)

AppImages need FUSE (version 2) to mount. If the terminal says `dlopen(): error loading libfuse.so.2` or `AppImages require FUSE to run`, install it:

| Distro | Command |
| ------ | ------- |
| Ubuntu / Debian | `sudo apt install libfuse2` |
| Fedora | `sudo dnf install fuse-libs` (provides `libfuse.so.2`) |
| Arch Linux | `sudo pacman -S fuse2` |

No FUSE at all (minimal container/VM, no `/dev/fuse`)? Extract instead — no mounting needed:

```bash
./release/PopCorn-0.1.0.AppImage --appimage-extract
./squashfs-root/popcorn-browser
```

### 2. .deb: installed with `dpkg -i`, dependencies left unconfigured

Never install with plain `sudo dpkg -i` — it does not resolve dependencies, so the install can finish "successfully" while required libraries are missing and the app then fails to start. Always use:

```bash
sudo apt install ./release/popcorn_0.1.0_amd64.deb
```

`apt` pulls in the declared dependencies (GTK, NSS, GBM, ALSA, DRM, …). If a previous `dpkg -i` left the package half-configured, repair it with `sudo apt -f install`.

### 3. Launched as root (or with sudo)

Electron refuses to run as root without `--no-sandbox` and exits immediately with `FATAL: Running as root without --no-sandbox is not supported` (exit code 133). PopCorn Browser ships a launcher that adds `--no-sandbox` automatically when it detects it is running as root, and the desktop file's `Exec` line also passes `--no-sandbox`, so this should no longer stop the app — but prefer running as your normal user anyway. If you still see the FATAL line, you are on a build from before this fix; update to the latest release.

### 4. Launched as a normal user: `Permission denied`, or the SUID sandbox FATAL

Two launch failures that only hit non-root users were fixed in the 2026-11-21 rebuild:

- **`Permission denied` (exit 126) when running `popcorn-browser`.** The launcher script shipped with mode 0750, so anyone but root could not execute it. Fixed: the packaged launcher is now explicitly mode 0755.
- **`FATAL: The SUID sandbox helper binary was found, but is not configured correctly` (exit 133).** Electron requires `chrome-sandbox` to be owned by root with mode 4755. The `.deb` now sets that mode on install (its `postinst` runs `chmod 4755` unconditionally), and the desktop file's `Exec` line passes `--no-sandbox`, so the sandbox path is bypassed even if the setuid bit is ever lost. If you installed an older `.deb` and see this FATAL, either reinstall the latest `.deb` or fix it by hand: `sudo chmod 4755 "/opt/PopCorn Browser/chrome-sandbox"`.

### Still nothing?

- Compare the terminal output with the three cases above.
- Missing shared library (e.g. `error while loading shared libraries: libgbm.so.1: cannot open shared object file`)? Reinstall via `apt` as in case 2 — the .deb declares all Electron 44 runtime libraries (`libgtk-3-0`, `libnss3`, `libgbm1`, `libasound2t64`, `libdrm2`, …). Note the `t64` names: on Ubuntu 24.04 the old `libasound2` / `libatk-bridge2.0-0` / `libcups2` packages no longer exist — the .deb now declares `libasound2t64`, `libatk-bridge2.0-0t64` and `libcups2t64` instead, so installing a pre-2026-11-21 `.deb` on Ubuntu 24.04 fails with "no installation candidate".
- Fresh profile after the rename: settings and bookmarks live in `~/.config/PopCorn Browser` (previously `~/.config/LightBrowser`). The rename starts a fresh profile — copy the old folder's JSON files over if you want your data back.

Diagnosed 2026-11-20 on this machine: the packaged build run as root died instantly with `FATAL: Running as root without --no-sandbox is not supported` (exit 133), while the same build with `--no-sandbox` stayed open; the AppImage without FUSE failed with `dlopen(): error loading libfuse.so.2` (exit 1), while `--appimage-extract` worked; the old `.deb` declared no `libgbm1`/`libasound2`/`libdrm2` dependencies (now declared). The root launcher itself was verified end to end on a copy of the packaged build — root launch with no flags stays open, no FATAL.

Diagnosed 2026-11-21 (non-root launch, same machine): the packaged launcher shipped mode 0750, so a normal user got `Permission denied` (exit 126) before anything ran — fixed by an explicit `chmod 0755` in the `afterPack` hook. Bypassing the launcher, the real binary died with the SUID sandbox FATAL (exit 133) because `chrome-sandbox` shipped 0755 and electron-builder's generated postinst only chmods 4755 when user namespaces fail — fixed by an unconditional `chmod 4755` in the `.deb`'s after-install step, plus `--no-sandbox` on the desktop file's `Exec` line as a second line of defence. The `.deb` also declared `libasound2`, which has no candidate on Ubuntu 24.04 (renamed `libasound2t64`) — the Depends list now uses the `t64` names (`libasound2t64`, `libatk-bridge2.0-0t64`, `libcups2t64`) and the full Electron 44 runtime set. The rebuilt installers still need their launch check: on 2026-11-21 the rebuilt `.deb` and AppImage were produced (wrapper 0755, corrected Depends, unconditional `chmod 4755` after-install step, `--no-sandbox` on the desktop `Exec` line), but the extraction-based launch verification (AppImage and `.deb`, as root and as an unprivileged user) was blocked by an execution-risk check on the package inspection output and is still pending — see the 2026-11-21 build notes. Do not treat this paragraph as a verification claim until that check is done.

## File structure

```
lightbrowser-linux/
├── package.json                  # scripts, deps, electron-builder config
├── vite.config.mjs               # Vite: React plugin, outDir dist/renderer
├── index.html                    # renderer entry (loads src/renderer/main.jsx)
├── install.sh                    # ffmpeg + yt-dlp installer
├── ARCHITECTURE.md               # binding architecture contract
├── SEED.md                       # PopCorn Seed sleep/wake system (v0.3.0)
├── POPCORN-EXTENSIONS.md         # PopCorn-only extensions (v0.3.0)
├── POPCORN-DESIGN.md             # flat/natural/modern design tokens (v0.3.0)
├── demo-extensions/
│   └── seed-chip/                # demo PopCorn extension (popcorn.json + content.js)
├── scripts/
│   └── build-preload.js          # generates src/preload/webview-preload.js (see below)
├── src/
│   ├── main/                     # Electron main process (core module)
│   │   ├── main.js               # window, session, menu, popups, downloads
│   │   ├── store.js              # JSON-file store (bookmarks/history/settings)
│   │   ├── ipc.js                # all ipcMain registrations
│   │   ├── profiles.js           # PopCorn Profiles helpers (v0.3.0)
│   │   ├── MODULE.md             # core module notes + integration contract
│   │   └── DEPS.md               # core dependencies
│   ├── preload/
│   │   ├── main-preload.js       # contextBridge: window.lb (main window)
│   │   ├── video-detect.js       # SOURCE: video detection (inlined into webview-preload.js)
│   │   ├── reader.js             # SOURCE: Readability extract (inlined into webview-preload.js)
│   │   ├── login-detect.js       # SOURCE: login-form detection + autofill (v0.3.0, inlined)
│   │   ├── popcorn-api.js        # SOURCE: window.popcorn shim (v0.3.0, inlined)
│   │   └── webview-preload.js    # GENERATED by scripts/build-preload.js — do not edit by hand
│   ├── renderer/                 # React app (tabs, toolbar, panels)
│   │   └── lib/lb.js             # settings defaults, search resolution, partitions
│   ├── downloader/               # yt-dlp wrapper + download manager
│   ├── adblock/                  # @ghostery/adblocker-electron integration
│   ├── passwords/                # encrypted password vault (v0.3.0)
│   ├── popcorn-extensions/       # PopCorn-only extension loader (v0.3.0)
│   ├── extensions/               # RETIRED in v0.3.0 (Chrome system archive — not loaded, not packed)
│   └── reader/                   # Readability integration (main-process path)
└── release/                      # packaged AppImage + .deb + Windows installers (after build)
```

Data is stored in the Electron user-data folder (`~/.config/PopCorn Browser` on Linux) as one JSON file per key: `bookmarks.json`, `history.json`, `settings.json`, `downloads.json`, plus the per-profile vault files `passwords.json` / `passwords-<profile-id>.json` (encrypted) and the `popcorn-extensions/` + `popcorn-extensions-data/` folders.

## Settings

Defaults (changeable in the app, persisted in `settings.json`):

| Setting | Default |
| ------- | ------- |
| Home page | https://duckduckgo.com |
| Search engine | duckduckgo (7 built-ins + custom `%s` engines) |
| Dark mode | on |
| Download folder | OS default Downloads folder |
| Default quality | best |
| Default format | mp4 |
| Ad blocking | on (main session only) |
| Reader font size | 18 |
| Reader theme | dark |
| Suspend inactive tabs after | 5 min |
| Profiles | Default (add more in Settings → Profiles) |

## Honest limits

- **Extensions are PopCorn-only, not Chrome (v0.3.0).** Chrome extensions are deliberately NOT loaded: no `manifest.json`, no Chrome Web Store, no `chrome.*` APIs. Extensions are `popcorn.json` folders with content scripts and the small `window.popcorn` API (`storage.local`, `tabs.create`, `runtime.id`). No background pages or service workers in v0.3.0, no access to history, downloads or the password vault, and extension storage is plain JSON (not encrypted — never store secrets there). See `POPCORN-EXTENSIONS.md`.
- **Password vault sync is NOT built (follow-up).** The vault is local-only: one encrypted file per profile on this machine. Syncing vaults between machines needs a server (or a manual export file) and does not exist yet — do not expect passwords to follow you to another computer.
- **Ad blocking runs on the main session only.** Profiles other than Default and private windows get no adblocking in v0.3.0 (the blocker module keeps a single global session).
- **Ad blocking cannot block 100% of ads.** Filter lists are community-maintained and advertisers constantly change their delivery. YouTube ads in particular are a moving target — YouTube changes its ad delivery frequently and countermeasures lag behind. The engine was verified against the bundled lists (it blocks the major ad/tracker scripts listed above), but that is not a guarantee for any specific site or day.
- **Seed "memory saved" is an estimate.** The 🌱 indicator estimates ~60 MB per sleeping tab; it is not a measured per-tab figure. Live process memory (from `app.getAppMetrics`) is shown alongside it.
- **Download pause/resume does not work on Windows.** Pause uses POSIX SIGSTOP/SIGCONT on the yt-dlp child process, which does not exist on Windows. Downloads still complete on Windows; only pausing is broken there.
- **Windows builds are unsigned.** SmartScreen will warn on first run of the NSIS Setup and the portable exe. No code-signing certificate has been bought.
- **Performance targets are design targets, not measured results.** The goals are a small memory footprint and fast startup, but no RAM or startup-time numbers have been measured for this build, and none are claimed.
- **Video downloads need yt-dlp and ffmpeg.** Without them the downloader cannot fetch formats or merge audio/video — run `./install.sh` first. Without yt-dlp the download dialog still opens and falls back to the standard quality list, but starting a download fails with a clear error. Some sites actively block yt-dlp, and formats offered depend on what the site exposes. DRM-protected streams (Widevine) cannot be downloaded.
- **The download dialog opens only when the floating button is clicked** (fixed 2026-11-20 after delivery: automatic detection no longer pops the dialog — it only shows the floating button; clicking it opens the dialog). Videos too small for a floating button (<120×60 px) have no dialog entry point.
- **Video generation / playback is limited by Chromium**, not by PopCorn Browser: sites that require Widevine DRM (Netflix, Spotify web player, …) will not play protected content unless a Widevine build is provided, which Electron does not ship by default.
- **Blob/MSE videos are detected but not always downloadable.** A `blob:` URL or an `.m3u8` stream is reported with title/duration where available, but the bytes may only exist inside the page's own player; yt-dlp handles most `.m3u8` cases, plain `blob:` URLs generally cannot be downloaded directly.
- **Platforms.** Linux x64 (AppImage + .deb) and Windows x64 (NSIS Setup + portable exe). macOS builds are not configured. Installs on the user's real Mint and Windows machines have not been tested here yet.
- **AppImages need FUSE.** Running the AppImage requires `libfuse.so.2` and a `/dev/fuse` device (standard on desktop Linux; missing in minimal containers/VMs). Without FUSE, extract it instead: `./PopCorn-*.AppImage --appimage-extract` and run `squashfs-root/popcorn-browser`. See [Troubleshooting — the app won't open](#troubleshooting--the-app-wont-open).
- **Package metadata placeholders.** The `.deb` maintainer and homepage are placeholders on the RFC-reserved `example.com` domain (`maintainer@example.com`, `https://example.com/popcorn-browser`) — replace them in `package.json` (`homepage`, `author`, `build.linux.maintainer`) with your real details before distributing.
- **Running as root needs `--no-sandbox` — now handled automatically.** Electron refuses to start as root without it; the packaged launcher (installed by the `afterPack` hook in `scripts/after-pack.js`) adds `--no-sandbox` when it detects uid 0, and `src/main/main.js` adds it as a safety net. Normal desktop users are unaffected. See [Troubleshooting — the app won't open](#troubleshooting--the-app-wont-open).

## Webview preload: why it is generated

A `<webview>` accepts only one preload file, and that preload runs in Electron's sandboxed preload context, where `require()` can **only** resolve the `electron` module (verified at runtime on Electron 44.11.5: `require('./video-detect.js')`, `require('fs')`, `require('path')` and `require('@mozilla/readability')` all fail with "module not found", and `__dirname` is undefined). The combined preload therefore cannot require its siblings — `scripts/build-preload.js` inlines `src/preload/video-detect.js`, Mozilla Readability (`Readability.js`, verbatim), `src/preload/reader.js`, `src/preload/login-detect.js` (login-form detection + autofill, v0.3.0) and `src/preload/popcorn-api.js` (the `window.popcorn` shim, v0.3.0) into the single generated `src/preload/webview-preload.js`. It runs automatically via the `predev` / `prebuild` / `prebuild:linux` npm hooks. The reader API is exposed with `contextBridge.exposeInMainWorld`, because the preload runs in an isolated JavaScript world: a plain `window.__LB_READER__ = …` assignment is invisible from the page (the DOM is shared, JS globals are not). The `window.popcorn` shim is injected the same way, as a `<script>` element at document-start. Inlined sources must not contain backticks (they live inside a template literal in the build script).

## Verified on 2026-12-04 — v0.3.0 (this machine)

- `npm test`: 54 unit tests pass (vault 14/14, PopCorn extensions 16/16, lb.js search resolution 24/24).
- `npm run build` (Vite) clean — 38 modules, JS 244 kB.
- End-to-end CDP run, **41/41 checks pass**: launch/version 6/6, search engines (Brave + Google URL checks + custom engine) 3/3, find-in-page 2/2, password vault (save/list/autofill/delete + no plaintext on disk) 7/7, private window 3/3, Seed sleep-now + wake 5/5, PopCorn extensions (loader + Chrome refusal + content script + `window.popcorn` + storage) 5/5, profiles (create/switch/partition) 4/4, local download 2/2, real YouTube download 1/1 ("Me at the zoo", 240p, merged mp4), no renderer exceptions 1/1.
- Restart-persistence test, **9/9 + 8/8**: two profiles logged in on a local login page with different accounts + saved passwords, app quit gracefully and relaunched with the same user data — both profiles still signed in (cookies, not mixed), both vault files on disk, no plaintext passwords.
- Real YouTube download verified twice (E2E + direct yt-dlp): format 18 no longer exists for the test video — the test uses `134+140` (240p video + audio, ffmpeg-merged).
- Bugs found by the tests and fixed in v0.3.0: `closeTab` calling `setTabs` inside a `setTabs` updater (duplicated the tab list, 0 webviews); first tab mounting on `persist:main` before the saved profile was known (relaunched Work tab kept Default's cookies); profile switcher going stale when a profile was created via IPC/another window (now `lb:profiles-changed` broadcast); demo content script's header comment containing `*/` (whole file failed to parse).
- Not verified here: real Google/Yahoo sign-in (local login pages only — the sandbox has no trusted path to google.com; the app's Chromium also does not trust this sandbox's egress CA, so https search pages fail with ERR_CERT_AUTHORITY_INVALID here); installs on the user's real Mint/Windows machines; the Windows build launching on real Windows (Wine build only — see below).

## Verified on 2026-11-20 (this machine) — v0.1.0 baseline

- `npm install` clean (433 packages); `npm run build` (Vite) clean — 30 modules, JS 199 kB / 61.9 kB gzip.
- Production app launches under Xvfb; main window renders (title, tab bar, address bar, shield/reader/download icons); `window.lb` exposes `adblock, dl, ext, nav, paths, reader, settings, shell, store`; no console exceptions.
- Video detection end-to-end against a local page with a `<video>`: floating button appears (32×32, top-right of the video, opacity 0.35); the download dialog opens with qualities 144p–4K/Best and formats MP4/MP3/WEBM; with yt-dlp 2026.10.26 installed, `getFormats` returns real formats and a real download completes (`done`, 100%) with the file byte-identical on disk (23,029 bytes). Without yt-dlp the dialog falls back to the standard quality list with a clear error.
- Reader: `window.__LB_READER__.extract()` on the test article returns the title and 623 characters of article text.
- Adblock: the downloaded engine (6.5 MB cache) blocks `adsbygoogle.js`, `google-analytics.com/analytics.js`, DoubleClick `gpt.js`/`dc.js`, Facebook `fbevents.js`, and allows benign scripts (8/8 checks).
- Extensions: `ext.list()` returns `[]` with no extensions installed; the extension manager IPC works (an early-startup race that logged one `lb:ext-list` error is fixed by gating calls on init).
- Download history survives an app restart (a startup wipe bug was found and fixed).
- `npm run build:linux` produces `release/PopCorn-0.1.0.AppImage` and `release/popcorn_0.1.0_amd64.deb` (verified after the rename rebuild: 158,353,554 / 123,826,048 bytes); the packaged asar contains all feature modules (`src/downloader`, `src/adblock`, `src/extensions`, `src/reader`) and all production dependencies; the extracted AppImage launches and renders correctly. The AppImage itself could not be *mounted* in this VM (no `/dev/fuse` device — see FUSE note above); it was verified by extraction instead.
- Not verified: real-site video downloads (YouTube/TikTok/Facebook/Instagram — no live test; yt-dlp against real sites was not exercised), real ad-blocking in a live page (engine-level only), any specific Chrome extension, RAM/startup measurements.

## Development notes

- Main-process code is plain CommonJS JavaScript (`src/main`, `src/preload`, `src/downloader`, `src/adblock`, `src/passwords`, `src/popcorn-extensions`, `src/reader`). React components are `.jsx`. (`src/extensions/` is retired in v0.3.0 — do not add code there.)
- Verify plain JS with `node --check <file>` and JSX with esbuild (`npx --yes esbuild --jsx=automatic --outfile=/dev/null <file>`).
- Do not run `npm install` blindly after editing `package.json` in a shared phase — dependency merges are coordinated per `ARCHITECTURE.md`.
- The architecture contract is `ARCHITECTURE.md`. It defines file ownership, the IPC surface (`window.lb`), the settings schema, and the data store. Follow it; do not improvise new channels.

## License

MIT — see [LICENSE](LICENSE).

## Download

Ready-to-install builds are on the
[Releases page](https://github.com/woodjinald4-del/popcorn-browser/releases):
Linux `.deb` and AppImage, Windows NSIS Setup and portable exe.
