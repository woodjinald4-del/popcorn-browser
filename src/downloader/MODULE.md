# Video Downloader module

The most important module of PopCorn Browser: detect videos on any page,
offer quality/format choice, download them with yt-dlp, and manage a
persisted queue. Files owned by this module:

- `src/downloader/yt-dlp.js` — binary resolution, format listing, format
  selector, download spawning + progress parsing, plain-HTTPS direct
  downloads.
- `src/downloader/ffmpeg.js` — ffmpeg resolution (`ffmpeg-static` first,
  system `ffmpeg` fallback), merge + MP3 conversion.
- `src/downloader/manager.js` — `DownloadManager` (queue, persistence,
  pause/resume/cancel/retry, open-folder).
- `src/downloader/index.js` — re-exports + `registerIpc(ipcMain, manager)`.
- `src/preload/video-detect.js` — runs in every webview: video scan,
  floating button, download-link interception.
- `src/renderer/components/DownloadDialog.jsx` — quality/format modal.
- `src/renderer/components/DownloadManager.jsx` — queue + history list.
- `src/downloader/DEPS.md` — exact dependencies (`ffmpeg-static ^5.3.0`).

## Public API

### yt-dlp.js

```js
const { findYtDlp, getFormats, buildFormatSelector, download } = require('./yt-dlp');

findYtDlp()                       // string path | null
await getFormats(url)             // { formats: [{id, quality, ext, filesizeApprox, size, vcodec, acodec, fps, height, width}], title, thumbnail, duration }
buildFormatSelector(quality, format)
  // -> { format, extraArgs, container, note }
  //    Best -> 'bv*+ba/b'; 1080p -> 'bv*[height<=1080]+ba/b[height<=1080]';
  //    720p/480p/360p/144p analogous; 4K -> height<=2160.
  //    MP3 -> format 'ba/b', extraArgs ['--extract-audio','--audio-format','mp3'].
  //    WEBM -> 'bv*[ext=webm]+ba[ext=webm]/b[ext=webm]' + a note that it
  //    falls back to MP4 when a site offers no webm stream.
download({ url, formatId?, format?, quality?, outDir, filename? }, onProgress)
  // -> { child, promise, pause(), resume(), cancel() }
  //    promise resolves { filePath, status: 'done' }.
  //    onProgress({ percent, speed, eta, status }) — status is
  //    'downloading' | 'merging' | 'extracting' | 'done'.
  //    formatId === 'direct' downloads a plain file over HTTPS/HTTP
  //    (no yt-dlp), following up to 5 redirects.
```

### ffmpeg.js

```js
const { getFfmpegPath, hasFfmpeg, merge, toMp3 } = require('./ffmpeg');
getFfmpegPath()                   // string path | null
hasFfmpeg()                       // boolean
await merge(videoPath, audioPath, outPath)   // -c copy, no re-encode
await toMp3(inPath, outPath)      // libmp3lame VBR q2
```

### manager.js

```js
const { DownloadManager } = require('./manager');
const manager = new DownloadManager({
  storeGet: (key) => store.get(key),     // optional; injected by main
  storeSet: (key, value) => store.set(key, value), // optional
  downloadDir: '/home/user/Downloads',   // optional; default OS Downloads folder
  maxConcurrent: 2,                      // optional; default 2
});
manager.start({ url, title?, thumbnail?, duration?, quality?, format?, formatId?, outDir?, filename? }) // -> jobId
manager.pause(id) / manager.resume(id) / manager.cancel(id) / manager.retry(id) // -> boolean
manager.list()                    // deep copy of all jobs
manager.openFolder(id)            // shell.showItemInFolder(file) or openPath(dir) -> boolean
manager.on('progress', ({ jobId, percent, speed, eta, status, filename }) => {})
manager.on('job', (job) => {})    // full job record on every change
```

Job record: `{ id, url, title, thumbnail, duration, quality, format,
formatId, outDir, filename, filePath, status, percent, speed, eta, error,
createdAt }`, status `queued | downloading | paused | done | failed |
cancelled`. Jobs are persisted under the `downloads` store key (the JSON
store in `src/main/store.js`, injected by main via `storeGet`/`storeSet`).
Without injected store functions jobs live in memory only. Jobs left
`downloading`/`paused` by a previous crashed session are marked `failed`
with a "retry" hint on load, since their child process is gone.

### index.js

```js
const { DownloadManager, createManager, registerIpc } = require('./index');
registerIpc(ipcMain, manager);    // wires lb.dl.* handlers; returns unsubscribe()
```

IPC channels: `lb.dl.getFormats`, `lb.dl.start` (→ jobId), `lb.dl.pause`,
`lb.dl.resume`, `lb.dl.cancel`, `lb.dl.retry`, `lb.dl.openFolder`,
`lb.dl.list`; progress is pushed as `lb:dl-progress` to every window's
webContents.

### video-detect.js (webview preload)

Uses only `ipcRenderer.sendToHost`. Sends:

- `video-detected` `{ url, pageUrl, title, duration, thumbnail, source }`
  — `source` is `video-tag` | `performance` | `button`. Deduped by URL
  per page (a button click always re-sends). Blob: URLs are reported too.
- `download-link` `{ url, filename }` — for clicks on `<a>` links ending
  in `.mp4/.mp3/.zip/.apk/.exe/.pdf/.AppImage` or carrying a `download`
  attribute (click is preventDefaulted).

The floating button is a `position: fixed` div in `document.body`
(top-right of the video's bounding rect, 32px circle, opacity 0.35 until
hover, z-index 2147483647, pointer-events only on the button). It is
re-positioned on scroll/resize and every second, and removed when its
video leaves the DOM. It never sits inside the video element and never
changes page layout.

### Renderer components

- `DownloadDialog({ video, onStart, onClose })` — centered modal with
  thumbnail, title, duration, quality selector (144p/360p/720p/1080p/4K/
  Best), format selector (MP4/MP3/WEBM), download-location text field
  (prefilled from Settings, empty = Settings default), one Download
  button calling `onStart({ formatId, quality, format, outDir })`.
  Fetches formats via `lb.dl.getFormats(video.url)` on mount with a
  loading state; on failure it shows the error and falls back to the
  static quality list.
- `DownloadManager({ jobs, onRetry, onOpenFolder, onCancel, onPause, onResume })`
  — queue + history list; each job shows thumbnail/title, progress bar,
  percent, speed, ETA, status, and Pause/Resume/Cancel/Retry/Open folder
  buttons appropriate to its state.

## Pause / resume mechanics

Pause is **SIGSTOP / SIGCONT on the yt-dlp child process**, per the
architecture contract — not a re-spawn with `--continue` (which is not
reliable for yt-dlp partial files). Pausing freezes the child in place;
its `*.part` file stays on disk and the transfer continues from the same
byte offset on resume. A paused job keeps its queue slot (max 2
concurrent counts paused jobs). Cancel is **SIGKILL + delete `*.part` /
`*.ytdl` partial files**. Direct (plain-HTTPS) downloads pause/resume
the response stream instead, since there is no child process; cancel
destroys the request and deletes the partial file.

## Integration notes for the core agent

1. Add `ffmpeg-static ^5.3.0` to `package.json` (see DEPS.md) and make
   sure the packaged build unpacks it (electron-builder asar unpack for
   the ffmpeg binary), or rely on system ffmpeg from `install.sh`.
2. In main: create the manager with the JSON store injected and call
   `registerIpc(ipcMain, manager)`; expose the `lb.dl.*` functions and
   `lb.dl.onProgress` in `src/preload/main-preload.js` per ARCHITECTURE.md.
3. Add `src/preload/video-detect.js` (alongside `reader.js`) as a webview
   preload, and listen for webview `ipc-message` channels
   `video-detected` / `download-link` in the renderer (open the dialog /
   start a `formatId: 'direct'` job respectively).
4. `session.on('will-download')` interception (ARCHITECTURE.md) is main's
   job, not this module's; route those downloads into `manager.start`.

## Known limits (honest)

- **yt-dlp is required.** Without the binary, site downloads fail with a
  clear error; only plain direct-file links work.
- **Sites that block yt-dlp will fail.** YouTube, Instagram, TikTok and
  similar services change their extraction regularly and may require
  cookies / a logged-in session, rate-limit, or block yt-dlp outright.
  Failures surface the site's own error text; there is no workaround in
  this module.
- **DRM content cannot be downloaded.** Widevine/FairPlay-protected
  streams (Netflix, Disney+, Spotify, most paid streaming) cannot be
  saved by yt-dlp or by this module — that is a property of DRM, not a
  bug to fix here.
- **Blob: / MSE (.m3u8) URLs are detected, not necessarily downloadable.**
  A blob URL only exists inside the page that created it; yt-dlp cannot
  fetch it. HLS (.m3u8) URLs usually work when they are real network
  URLs. Segmented/encrypted HLS may fail.
- **Pause is process freeze, not a yt-dlp feature.** If the app quits
  while a job is paused/downloading, the child dies; on next launch the
  job is marked failed and must be retried (yt-dlp then resumes into
  the existing partial file where the site supports it).
- **MP3 conversion and video+audio merging need ffmpeg.** Without it,
  yt-dlp still downloads single-file formats, but a video-only format
  id stays video-only and MP3 extraction fails with a clear error.
- **WEBM is best-effort.** The selector asks for webm streams only; if
  a video has none, yt-dlp reports the format unavailable — use MP4.
- **Progress numbers come from yt-dlp.** Speed/ETA are yt-dlp's own
  estimates; for very small files they may jump straight to 100%.
- **No format is guaranteed for every quality.** A site may simply not
  offer 1080p/4K; the height-capped selector then takes the best stream
  at or below the requested height.
