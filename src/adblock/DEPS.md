# Adblock — dependencies

Verified against npm on 2026-11-20. Core agent: add these to `package.json`
(this module does not edit it).

## Direct dependencies

| Package | Version | Why |
|---|---|---|
| `@ghostery/adblocker-electron` | `^2.20.3` | Blocking engine (`ElectronBlocker`, prebuilt ads+tracking lists, cosmetic filters, CSP handling). **This replaces `@cliqz/adblocker-electron`** — see below. |
| `@ghostery/adblocker-electron-preload` | `^2.20.3` | Cosmetic-filter preload script, resolved at runtime for `session.registerPreloadScript`. (Also a transitive dep of the package above.) |
| `electron` | `^44` (44.1.0 or later in the 44 line; 44.11.5 was latest 44.x on 2026-11-19) | Peer of the adblocker (`electron: >11`) and the app runtime. **Pinned Electron version the core agent must use: 44.x.** See Electron note below. |

## Transitive dependencies (pulled in automatically)

| Package | Version |
|---|---|
| `@ghostery/adblocker` | `^2.20.3` |
| `tldts-experimental` | `^7.4.10` |

## No other dependencies

- `fetch` for the cold-start download of the prebuilt filter asset is the
  global `fetch` shipped with Electron 44's Node 22 runtime. No `cross-fetch`
  or other fetch polyfill is needed.
- No native modules.

## Why `@ghostery`, not `@cliqz` (contract deviation, documented)

ARCHITECTURE.md names `@cliqz/adblocker-electron`. That package is
**unmaintained**: its latest release is `1.34.0`, published **2024-10-16**,
with no release since. The same codebase moved to the `@ghostery` npm scope
in October 2024 (Ghostery is the author of both). `@ghostery/adblocker-electron`
`2.20.3` is the current, actively released successor (last modified
2026-10-28). The API used here — `ElectronBlocker.fromPrebuiltAdsAndTracking`,
`match()`, `fromElectronDetails`, `onBeforeRequest` / `onHeadersReceived` /
`onInjectCosmeticFilters` — was verified against the shipped `2.20.3`
declaration files and source. The `@cliqz` 1.x API is compatible in shape,
but pinning an unmaintained 2024 engine for a browser's adblocker would be
the worse choice; the Ghostery package is the maintained one.

## Electron version note

- Electron latest on 2026-11-20 is `45.4.1` (released 2026-11-19).
- The adblocker's peer range is `electron: >11`, so it is compatible with
  both 44 and 45 on paper.
- **Pin Electron 44.x**, because the extensions module (same app) is
  verified against the electron-browser-shell reference app, which pins
  Electron `^44.1.0` with `electron-chrome-extensions ^4.6.0`. Keeping one
  Electron version across modules matters more than chasing 45, which the
  reference shell had not adopted at the time of writing. Electron 45
  compatibility of the adblocker itself is expected (peer `>11`) but was not
  runtime-verified here — no Electron runtime is installed in this workspace.
