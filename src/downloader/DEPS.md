# Video Downloader — dependencies

These are the dependencies the **core agent** must add to `package.json`
(this module does not edit `package.json` itself).

## Runtime (npm)

| Package | Version | Purpose |
|---|---|---|
| `ffmpeg-static` | `^5.3.0` | Bundled ffmpeg binary (ffmpeg 6.1.1) used to merge separate video+audio files and to convert to MP3. `require('ffmpeg-static')` returns the binary path. The package downloads the platform binary at install time, so the build machine needs network access during `npm install`. |

## Runtime (system binaries — installed by `install.sh`, core agent owns it)

| Binary | Purpose |
|---|---|
| `yt-dlp` | Required for all site downloads (`getFormats`, `download`). Resolution order: PATH → `~/.local/bin/yt-dlp` → `/usr/local/bin/yt-dlp` → `./resources/yt-dlp`. If missing, downloads fail with a clear "yt-dlp was not found" error instead of silently doing nothing. |
| `ffmpeg` | Fallback when `ffmpeg-static` is not installed. `install.sh` installs it from the distro package manager. Used only for merging / MP3 conversion; plain single-file downloads work without it. |

## No other dependencies

- `electron` (already a project dependency) is used only for `shell.showItemInFolder` / `BrowserWindow` progress broadcast, both behind `try/catch` so the manager also loads outside Electron (tests).
- `yt-dlp` is **not** an npm dependency: it is a standalone binary and is resolved at runtime (see above).
- No new React dependencies: the two components use React + Tailwind only.
