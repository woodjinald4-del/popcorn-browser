# Core module — DEPS.md

Every dependency in `package.json`, with the version pinned there and why.
Versions were checked against npm on 2026-11-20.

## Runtime dependencies

| Package | Version in package.json | Notes |
| ------- | ----------------------- | ----- |
| `react` | `^18.3.1` | Renderer UI. React 18 per ARCHITECTURE.md (18.3.1 is the latest 18.x). |
| `react-dom` | `^18.3.1` | Renderer DOM rendering, matches React 18.3.1. |

## Dev dependencies

| Package | Version in package.json | Notes |
| ------- | ----------------------- | ----- |
| `electron` | `44.11.5` (exact) | **Pinned, not a range.** Latest Electron is 45.4.1, but `electron-chrome-extensions@4.10.0` was built/tested against Electron `^44.1.0` (its devDependency); 44.11.5 is the highest 44.x release. `@cliqz/adblocker-electron@1.34.0` accepts any Electron `>11`. See MODULE.md for the full reasoning. |
| `vite` | `^8.3.8` | Renderer dev server + build. Required by `@vitejs/plugin-react@6` (`vite: ^8.0.0`). Node >= 20.19 or >= 22.12. |
| `@vitejs/plugin-react` | `^6.3.0` | React Fast Refresh + JSX for Vite 8. |
| `tailwindcss` | `^3.4.19` | Utility CSS, v3 line per the task (3.4.19 is the latest v3). The renderer agent owns `tailwind.config.js` / `postcss.config.js`. |
| `postcss` | `^8.5.33` | CSS processing for Tailwind. |
| `autoprefixer` | `^10.7.0` | Vendor prefixes for Tailwind output. |
| `electron-builder` | `^26.18.0` | Packages AppImage + .deb for Linux x64. |
| `concurrently` | `^10.0.7` | Runs `vite` and `electron .` together in `npm run dev`. |

## Dependencies owned by other modules (NOT in package.json yet)

Per ARCHITECTURE.md, each non-core module lists its own dependencies in its
own `DEPS.md` and they are merged into `package.json` in a later phase.
Expected (to be confirmed by the owning agents):

- Adblock/reader: `@cliqz/adblocker-electron@^1.34.0`,
  `@mozilla/readability` (version per that agent's DEPS.md).
- Extensions: `electron-chrome-extensions@^4.10.0`,
  `electron-chrome-web-store` (version per that agent's DEPS.md, if compatible).
- Downloader: `ffmpeg-static` (version per that agent's DEPS.md); yt-dlp is a
  system binary installed by `install.sh`, not an npm package.
