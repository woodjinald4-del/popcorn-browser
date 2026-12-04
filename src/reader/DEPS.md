# Reader — dependencies

Verified against npm on 2026-11-20. Core agent: add these to `package.json`
(this module does not edit it).

## Direct dependencies

| Package | Version | Why |
|---|---|---|
| `@mozilla/readability` | `^0.6.0` | Article extraction (`Readability` + `isProbablyReaderable`). Latest release, published 2025-03-03. |
| `electron` | `^44` (44.1.0 or later in the 44 line; 44.11.5 was latest 44.x on 2026-11-19) | App runtime. **Pinned Electron version the core agent must use: 44.x** (shared with the adblock/extensions modules; the reference shell for extensions pins `^44.1.0`). |

## Transitive dependencies

None. `@mozilla/readability@0.6.0` has **zero dependencies** — it is a
single-file parser (`Readability.js`, ~2,800 lines) plus a small
`JSDOMParser.js`. Nothing else is downloaded at runtime.

## Notes

- No `jsdom` is used or needed: Readability runs against the real page
  `document` (in the page via `executeJavaScript`, or in the webview preload
  against the live DOM).
- The bundle is read from `node_modules` at runtime
  (`require.resolve('@mozilla/readability/Readability.js')`), so it works
  with no network — but the packager must ship the package (see MODULE.md).
