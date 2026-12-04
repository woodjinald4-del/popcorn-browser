# Extensions — dependencies

Verified against npm on 2026-11-20. Core agent: add these to `package.json`
(this module does not edit it).

## Direct dependencies

| Package | Version | Why |
|---|---|---|
| `electron-chrome-extensions` | `^4.10.0` | Chrome extension API support for Electron (`chrome.tabs`, popups/browser actions, background pages, context menus). Latest release, published 2026-10-25. |
| `electron-chrome-web-store` | `^0.13.0` | One-click install from the Chrome Web Store + programmatic install/update/uninstall. Latest release, published 2025-07-02. |
| `electron` | `^44` (44.1.0 or later in the 44 line; 44.11.5 was latest 44.x on 2026-11-19) | **Pinned Electron version the core agent must use: 44.x.** See Electron note below. |

## Transitive dependencies (pulled in automatically)

| Package | Version | Pulled in by |
|---|---|---|
| `debug` | `^4.3.1` / `^4.3.7` | both packages |
| `adm-zip` | `^0.5.16` | electron-chrome-web-store |
| `pbf` | `^4.0.1` | electron-chrome-web-store |
| `@types/chrome` | `^0.0.287` | electron-chrome-web-store |

## Electron version / compatibility (verified)

- **Pinned: Electron 44.x.** `electron-chrome-extensions` declares **no**
  `peerDependencies` and no `engines` field, so compatibility is established
  by its reference implementation: the `electron-browser-shell` sample app
  (same author, same repo) pins **`electron ^44.1.0`** with
  `electron-chrome-extensions ^4.6.0` and `electron-chrome-web-store ^0.10.0`
  (verified from the shell's `package.json` on 2026-11-20). This module uses
  the newer `4.10.0` / `0.13.0` releases of the same packages against that
  same Electron 44 line.
- Electron latest on 2026-11-20 is `45.4.1`. The reference shell had not
  adopted Electron 45 at the time of writing, so **45 is not the verified
  combination** — stay on 44.x unless the shell (or a runtime test here)
  confirms 45.
- MV3 service-worker background pages need Electron 35+ (service-worker
  preload scripts, added in Electron 35.0.0). Electron 44 is well past that.
- **No license key is needed.** The `electron-chrome-extensions` 4.0.0
  changelog mentions a required `license` constructor property, but the
  shipped `4.10.0` types and code contain **no** `license` option at all
  (verified by inspecting the published tarball) — that requirement was
  dropped before 4.10.0 and the changelog in the tarball is stale. The
  constructor is called with `{ session, ...tab/window callbacks }` only.
- Fallback **not** needed: `electron-chrome-extensions` is compatible, so
  the module uses it (plus `session.loadExtension` for unpacked loading).
  The `session.loadExtension`-only fallback described in
  ARCHITECTURE.md would apply only if a future Electron upgrade breaks the
  library.
