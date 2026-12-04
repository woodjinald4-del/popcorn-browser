# Adblock — module notes

## What it is

Network + cosmetic ad/tracker blocking for the `persist:main` session, a
per-tab blocked-count badge, a per-site whitelist (shield toggle), and a
popup/popunder gate for `setWindowOpenHandler`.

## Public API (`src/adblock/index.js`)

```js
const adblock = require('./src/adblock/index.js');

// Once, after app ready, in main:
await adblock.initAdblock(session, {
  storeGet,          // async (key) => value — app store getter
  storeSet,          // async (key, value) => void — app store setter
  cachePath,         // optional, default <userData>/adblock-engine.bin
  extraLists,        // optional, default [] — see filters.EXTRA_LISTS
  enabled,           // optional, default settings.adblockEnabled !== false
  notify,            // optional ({ tabId, blocked, trackers }) => void
});
adblock.registerIpc(ipcMain);

// In every tab webContents:
webContents.setWindowOpenHandler((details) => adblock.shouldAllowWindowOpen(details));
```

| Export | Signature | Notes |
|---|---|---|
| `initAdblock(session, options)` | `async -> { blocker, extraListsApplied, extraListErrors }` | Creates the engine (prebuilt asset, disk-cached), loads the whitelist, wires blocking. Idempotent per session. |
| `getBlockedCount(webContentsId)` | `-> { blocked, trackers }` | Zeros for unknown tabs. |
| `resetCount(webContentsId)` | `-> void` | Drop a tab's counters. |
| `isWhitelisted(host)` | `(string) -> boolean` | Sync, in-memory list (loaded at init). Accepts a URL or hostname. |
| `toggleWhitelist(hostOrUrl)` | `async -> { whitelisted, host }` | Adds/removes the host (or its parent domain) in `settings.adblockWhitelist` and persists it. |
| `refreshWhitelist()` | `async -> string[]` | Re-read the whitelist from the store. |
| `enableAdblock()` / `disableAdblock()` / `isEnabled()` | | Turn blocking off/on without destroying the engine. |
| `shouldAllowWindowOpen(details)` | `-> { action: 'allow' \| 'deny' }` | Directly usable as a `setWindowOpenHandler` handler. |
| `registerIpc(ipcMain)` | `-> void` | Wires `lb.adblock.getCount(tabId)` and `lb.adblock.toggleWhitelist(url)`. |
| `getStatus()` | `-> object` | Diagnostics (init/enabled/whitelist/tabs/lists). |
| `getBlocker()` / `getAdblockPreloadPath()` | | Engine instance / cosmetic preload path (main/tests). |

### IPC contract (renderer side, via `window.lb`)

- `lb.adblock.getCount(tabId)` → `{ blocked, trackers }`
- `lb.adblock.toggleWhitelist(url)` → `{ whitelisted, host }`
- Main pushes `lb:adblock-update` → `{ tabId, blocked, trackers }` on every
  blocked request (via `options.notify`, or broadcast to all BrowserWindows
  by default).

### Store contract

The module takes `{ storeGet, storeSet }` (same interface as the app store in
`src/main/store.js`). The whitelist lives at **`settings.adblockWhitelist`**
(array of hostnames), exactly as ARCHITECTURE.md specifies. Without a store
the whitelist is in-memory only. `settings.adblockEnabled` (default `true`)
is honoured at init when `options.enabled` is not given.

### Filter lists (`src/adblock/filters.js`)

- Base engine: `ElectronBlocker.fromPrebuiltAdsAndTracking(fetch)` — the
  Ghostery prebuilt asset covering **EasyList + EasyPrivacy + uBlock-style
  filters**. Serialized to `<userData>/adblock-engine.bin` after the first
  download, so later launches block with no network.
- Optional extras: `filters.EXTRA_LISTS` (uBlock Origin `filters.txt`,
  `privacy.txt`, `unbreak.txt` — all verified HTTP 200 on 2026-11-20) can be
  passed as `initAdblock`'s `extraLists`; they are merged with
  `updateFromDiff`. A failed extra list is logged and skipped, never fatal.
- `filters.hostFromUrl`, `filters.hostMatches` (subdomain-aware),
  `filters.isTrackerRequest` (third-party heuristic, below).

## How counting works (contract deviation, deliberate)

The library exposes **no blocked-request callback**, and Electron allows only
**one** `webRequest.onBeforeRequest` listener per session, so calling the
library's `enableBlockingInSession()` would make counting impossible. This
module therefore wires the blocker's own public handlers itself — the same
ones `enableBlockingInSession` registers — but with a counting
`onBeforeRequest` wrapper that calls `blocker.match()` with exactly the
library's semantics (main-frame passthrough, redirect support, cancel on
match). Cosmetic filtering and CSP header handling run the library's own
code, unchanged. Counters reset on each top-level navigation, so the badge
shows the current page's count.

## `trackers` is a heuristic

The prebuilt asset merges EasyList and EasyPrivacy, so a blocked request
cannot be traced back to the list it matched. A blocked request counts as a
**tracker** when the engine classifies it as third-party
(`request.isThirdParty`); first-party blocks count as ads. That is a real,
computed property of each request — not a guess about the domain — but it is
an approximation of "tracker", not per-list attribution, and the badge
should be presented that way.

## Popups (`shouldAllowWindowOpen`)

Electron does **not** expose the user-gesture flag to
`setWindowOpenHandler`, so "deny unless user gesture" cannot be implemented
literally. The helper uses what Chromium does expose: `disposition`
(link clicks / `target=_blank` arrive as `foreground-tab` /
`background-tab` / `default` and are allowed; scripted `window.open()`
arrives as `new-window` and is allowed only same-origin with the opener)
plus a scheme allow-list (`http:`/`https:`, and `about:blank` only when
opened from a real page). This stops popup/popunder spam while keeping
normal link clicks working. A same-origin scripted popup is still allowed,
and a cross-origin scripted popup (e.g. an OAuth window opened by script
rather than by a click) is denied — that trade-off is inherent to the
missing gesture signal.

## Honest limits

- **No adblocker blocks 100% of ads.** This one blocks the great majority of
  known ads and trackers via the EasyList / EasyPrivacy / uBlock filter
  lists. First-party ads, sponsored content, and anti-adblock countermeasures
  routinely get through.
- **YouTube ads are a moving target** and cannot be guaranteed blocked.
  YouTube changes its ad delivery specifically to defeat list-based
  blockers; expect breakage and filter-list updates, not a permanent fix.
- Filter lists go stale: the serialized engine cache is only rebuilt when
  the cache file is missing. Main should delete `<userData>/adblock-engine.bin`
  (or pass a fresh `cachePath`) to force a re-download of the current lists.
- Cosmetic filtering (hiding ad placeholders) needs the library's preload
  script registered on the session; it is registered by this module, but the
  packager must ship `node_modules` (see Integration notes).
- Whitelisting takes effect for requests made after the toggle; already
  loaded page resources stay as they are until the page reloads.

## ShieldButton (`src/renderer/components/ShieldButton.jsx`)

Props: `{ count, whitelisted, onToggleWhitelist }`. Shield icon + badge with
the blocked count (capped at `99+`); whitelisted state renders a muted,
slashed shield with an `OFF` tag and no active badge. Click calls
`onToggleWhitelist()` with no arguments — the parent toggles the whitelist
for the current site and updates the props.

## Integration notes for the core agent

1. Call `initAdblock(session, { storeGet, storeSet })` after `app.whenReady`,
   before (or right after) the first window loads; `registerIpc(ipcMain)` in
   the same place. Deferring init until after first paint is fine — pages
   loaded before init are simply unblocked until then.
2. Wire `webContents.setWindowOpenHandler` on every tab webContents with
   `shouldAllowWindowOpen`.
3. The renderer maps its tab id to a webContents id for `getCount`
   (`webview.getWebContentsId()`); `getCount` returns zeros for ids it does
   not know.
4. Packaging: `@ghostery/adblocker-electron`,
   `@ghostery/adblocker-electron-preload` and `@ghostery/adblocker` must be
   resolvable at runtime (`require.resolve` from `src/adblock/`), i.e. the
   production `node_modules` must be included in the packaged app.
