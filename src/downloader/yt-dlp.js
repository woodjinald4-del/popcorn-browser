'use strict';

/**
 * yt-dlp wrapper for PopCorn Browser.
 *
 * Binary resolution order (first executable hit wins):
 *   1. any `yt-dlp` on PATH
 *   2. ~/.local/bin/yt-dlp
 *   3. /usr/local/bin/yt-dlp
 *   4. <project>/resources/yt-dlp (bundled binary, electron-builder `extraResources`)
 *   5. <process.resourcesPath>/resources/yt-dlp (packaged app)
 *
 * No yt-dlp binary is bundled by this module itself; install.sh installs it
 * system-wide, and the user can also drop a binary in ~/.local/bin.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');

const PROGRESS_TEMPLATE = '%(progress._percent_str)s %(progress._speed_str)s %(progress._eta_str)s';

function isExecutable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch (_) {
    return false;
  }
}

/**
 * Locate the yt-dlp binary. Returns the absolute path, or null if not found.
 * Synchronous: it only probes the filesystem, it never spawns a process.
 */
function findYtDlp() {
  const candidates = [];

  // 1. PATH
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, 'yt-dlp'));
  }

  // 2. ~/.local/bin/yt-dlp
  candidates.push(path.join(os.homedir(), '.local', 'bin', 'yt-dlp'));

  // 3. /usr/local/bin/yt-dlp
  candidates.push('/usr/local/bin/yt-dlp');

  // 4. bundled next to the project: <project>/resources/yt-dlp
  candidates.push(path.join(__dirname, '..', '..', 'resources', 'yt-dlp'));

  // 5. packaged app resources dir
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'resources', 'yt-dlp'));
  }

  // Windows: the bundled yt-dlp is a Python script (shebang) and the
  // ffmpeg-static-style Linux binary cannot run on Windows — the Windows
  // build ships yt-dlp.exe as a win-only extraResource at
  // <resources>/win-tools/yt-dlp.exe (see package.json `win`). On win32
  // try the .exe variants FIRST: fs.accessSync(X_OK) succeeds for any
  // existing file on Windows, so a bare-name hit on the script would
  // otherwise shadow the working .exe.
  if (process.platform === 'win32') {
    const exeCandidates = candidates.map((c) => c + '.exe');
    if (process.resourcesPath) {
      exeCandidates.push(path.join(process.resourcesPath, 'win-tools', 'yt-dlp.exe'));
    }
    exeCandidates.push(path.join(__dirname, '..', '..', 'build', 'win', 'yt-dlp.exe'));
    for (const candidate of exeCandidates) {
      if (isExecutable(candidate)) return candidate;
    }
  }

  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

/**
 * Strip characters that are illegal in filenames on Windows/Linux/macOS,
 * collapse whitespace, and cap the length. Returns a safe base name
 * (without guaranteeing an extension).
 */
function sanitizeFilename(name) {
  const cleaned = String(name || 'download')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '');
  const truncated = cleaned.slice(0, 180) || 'download';
  return truncated;
}

function qualityLabelForFormat(format) {
  if (format.height) return `${format.height}p`;
  if (format.vcodec === 'none' || format.vcodec == null) {
    // Audio-only stream.
    return 'audio';
  }
  if (format.format_note) return String(format.format_note);
  return 'unknown';
}

/**
 * Run `yt-dlp --dump-json --no-playlist <url>` and parse the result.
 * Returns { formats, title, thumbnail, duration } where formats is
 * [{ id, quality, ext, filesizeApprox, size, vcodec, acodec, fps }]
 * sorted by height descending (audio-only formats last).
 * Throws if yt-dlp is missing, the URL is unsupported, or the output
 * cannot be parsed.
 */
function getFormats(url) {
  return new Promise((resolve, reject) => {
    if (!url || typeof url !== 'string') {
      reject(new Error('getFormats: a URL string is required'));
      return;
    }
    const binary = findYtDlp();
    if (!binary) {
      reject(new Error(
        'yt-dlp was not found. Install it (see install.sh) or place the binary in ~/.local/bin/yt-dlp.'
      ));
      return;
    }

    const child = spawn(binary, ['--dump-json', '--no-playlist', url], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (_) { /* already gone */ }
      reject(new Error('getFormats: yt-dlp timed out after 60s'));
    }, 60000);
    timer.unref();

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`getFormats: failed to run yt-dlp: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const detail = stderr.trim().split('\n').slice(-3).join(' ') || `exit code ${code}`;
        reject(new Error(`getFormats: yt-dlp failed for this URL: ${detail}`));
        return;
      }
      let info;
      try {
        info = JSON.parse(stdout.trim());
      } catch (_) {
        // --dump-json prints one JSON object; be tolerant of leading noise.
        const start = stdout.indexOf('{');
        const end = stdout.lastIndexOf('}');
        if (start === -1 || end === -1) {
          reject(new Error('getFormats: yt-dlp returned output that is not JSON'));
          return;
        }
        try {
          info = JSON.parse(stdout.slice(start, end + 1));
        } catch (parseErr) {
          reject(new Error(`getFormats: could not parse yt-dlp output: ${parseErr.message}`));
          return;
        }
      }

      const seen = new Set();
      const formats = (Array.isArray(info.formats) ? info.formats : [])
        .filter((f) => f && f.format_id && !seen.has(f.format_id) && seen.add(f.format_id))
        .map((f) => ({
          id: String(f.format_id),
          quality: qualityLabelForFormat(f),
          ext: f.ext || '',
          filesizeApprox: f.filesize_approx ?? f.filesize ?? null,
          size: f.filesize_approx ?? f.filesize ?? null,
          vcodec: f.vcodec || 'none',
          acodec: f.acodec || 'none',
          fps: f.fps ?? null,
          height: f.height ?? null,
          width: f.width ?? null,
        }))
        .sort((a, b) => (b.height || 0) - (a.height || 0));

      let thumbnail = '';
      if (typeof info.thumbnail === 'string') thumbnail = info.thumbnail;
      else if (Array.isArray(info.thumbnails) && info.thumbnails.length) {
        thumbnail = info.thumbnails[info.thumbnails.length - 1].url || '';
      }

      resolve({
        formats,
        title: info.title || '',
        thumbnail,
        duration: typeof info.duration === 'number' ? info.duration : null,
      });
    });
  });
}

const QUALITY_FORMATS = {
  best: 'bv*+ba/b',
  '2160p': 'bv*[height<=2160]+ba/b[height<=2160]',
  '4k': 'bv*[height<=2160]+ba/b[height<=2160]',
  '1080p': 'bv*[height<=1080]+ba/b[height<=1080]',
  '720p': 'bv*[height<=720]+ba/b[height<=720]',
  '480p': 'bv*[height<=480]+ba/b[height<=480]',
  '360p': 'bv*[height<=360]+ba/b[height<=360]',
  '144p': 'bv*[height<=144]+ba/b[height<=144]',
};

/**
 * Map a user quality + container choice to yt-dlp arguments.
 *
 * @param {string} quality - 'best' | '1080p' | '720p' | '480p' | '360p' | '144p' | '4K'
 * @param {string} format  - 'mp4' | 'mp3' | 'webm'
 * @returns {{ format: string, extraArgs: string[], container: string, note: string|null }}
 *   `format` is the value for yt-dlp `-f`; `extraArgs` are extra CLI flags
 *   (e.g. audio extraction for MP3). For MP3, `format` is the best-audio
 *   selector and the real conversion happens via --extract-audio.
 *   For WEBM the selector asks for webm streams only; if a site offers no
 *   webm stream yt-dlp will fail with "requested format not available" —
 *   the caller should then fall back to the MP4 selector (see `note`).
 */
function buildFormatSelector(quality, format) {
  const container = String(format || 'mp4').toLowerCase();
  const q = String(quality || 'best').toLowerCase().replace(/\s/g, '');

  if (container === 'mp3') {
    return {
      format: 'ba/b',
      extraArgs: ['--extract-audio', '--audio-format', 'mp3'],
      container: 'mp3',
      note: null,
    };
  }

  if (container === 'webm') {
    return {
      format: 'bv*[ext=webm]+ba[ext=webm]/b[ext=webm]',
      extraArgs: [],
      container: 'webm',
      note: 'If no webm stream exists for this video, yt-dlp reports the format as unavailable; fall back to the MP4 selector for the same quality.',
    };
  }

  // MP4 (default) and anything else: height-capped best video + best audio.
  const heightKey = q === '4k' ? '4k' : q;
  const formatString = QUALITY_FORMATS[heightKey]
    || QUALITY_FORMATS[q.replace('p', '') + 'p']
    || QUALITY_FORMATS.best;
  return { format: formatString, extraArgs: [], container: 'mp4', note: null };
}

/**
 * Parse one yt-dlp progress line into { percent, speed, eta, status }.
 * Handles both the custom --progress-template output
 * (" 45.2% 1.23MiB/s 00:04") and the default "[download] 45.2% of …"
 * lines. Returns null when the line carries no progress information.
 */
function parseProgressLine(line) {
  if (!line) return null;
  const text = line.trim();
  if (!text) return null;

  if (/\[download\] Destination:/.test(text)) return { status: 'downloading', destination: text.split('Destination:')[1].trim() };
  if (/\[Merger\] Merging/.test(text)) return { status: 'merging' };
  if (/\[ExtractAudio\] Destination:/.test(text)) return { status: 'extracting', destination: text.split('Destination:')[1].trim() };
  if (/\[download\] 100%/.test(text)) return { percent: 100, status: 'downloading' };

  const percentMatch = text.match(/(\d+(?:\.\d+)?)%/);
  if (!percentMatch) return null;
  const percent = parseFloat(percentMatch[1]);

  // Speed: "at 1.23MiB/s" (default) or bare "1.23MiB/s" (template output).
  let speed = '';
  const speedMatch = text.match(/(?:at\s+)?(\d+(?:\.\d+)?\s*(?:[KMGT]?iB|B)\/s)/i);
  if (speedMatch) speed = speedMatch[1].replace(/\s+/g, '');

  // ETA: "ETA 00:04" (default) or trailing "00:04" / "00:04:12" (template).
  let eta = '';
  const etaMatch = text.match(/ETA\s+(\d{2}:\d{2}(?::\d{2})?)/i);
  if (etaMatch) eta = etaMatch[1];
  else {
    const tailMatch = text.match(/(\d{2}:\d{2}(?::\d{2})?)\s*$/);
    if (tailMatch) eta = tailMatch[1];
  }

  return { percent, speed, eta, status: 'downloading' };
}

function deletePartials(outDir, baseName) {
  try {
    for (const entry of fs.readdirSync(outDir)) {
      if (!entry.startsWith(baseName)) continue;
      if (/\.(part|ytdl|temp|tmp)$/.test(entry) || entry.includes('.part')) {
        try { fs.unlinkSync(path.join(outDir, entry)); } catch (_) { /* best effort */ }
      }
    }
  } catch (_) { /* outDir may not exist yet */ }
}

function makeHandle(child, promise, pauseFn, resumeFn, cancelFn) {
  return {
    child: child || null,
    promise,
    pause: pauseFn,
    resume: resumeFn,
    cancel: cancelFn,
  };
}

/**
 * Plain HTTPS/HTTP file download (used when formatId === 'direct'):
 * no yt-dlp involved. Follows up to 5 redirects, writes to
 * <outDir>/<filename>, and reports { percent, speed, eta, status }
 * through onProgress. The returned handle supports pause() (pauses the
 * response stream), resume(), and cancel() (destroys the request and
 * deletes the partial file).
 */
function directDownload(args, onProgress) {
  const { url, outDir, filename } = args;
  const filePath = path.join(outDir, filename);
  let cancelled = false;
  let paused = false;
  let req = null;
  let res = null;
  let fileStream = null;

  const promise = new Promise((resolve, reject) => {
    const startTime = Date.now();
    let received = 0;
    let total = null;

    const fetchOnce = (currentUrl, redirectsLeft) => {
      if (cancelled) return;
      const lib = currentUrl.startsWith('https:') ? https : http;
      req = lib.get(currentUrl, {
        headers: { 'User-Agent': 'PopCornBrowser/0.2.0' },
      }, (response) => {
        res = response;
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          if (redirectsLeft <= 0) {
            reject(new Error('direct download: too many redirects'));
            return;
          }
          const next = new URL(response.headers.location, currentUrl).toString();
          response.resume();
          fetchOnce(next, redirectsLeft - 1);
          return;
        }
        if (response.statusCode !== 200) {
          reject(new Error(`direct download: HTTP ${response.statusCode}`));
          return;
        }
        total = parseInt(response.headers['content-length'], 10);
        if (!Number.isFinite(total)) total = null;
        fileStream = fs.createWriteStream(filePath);
        response.on('data', (chunk) => {
          received += chunk.length;
          const elapsed = Math.max((Date.now() - startTime) / 1000, 0.1);
          const speedBps = received / elapsed;
          const percent = total ? Math.min(100, (received / total) * 100) : null;
          const eta = total && speedBps > 0
            ? new Date(Math.round(((total - received) / speedBps) * 1000)).toISOString().slice(11, 19)
            : '';
          if (typeof onProgress === 'function') {
            onProgress({
              percent,
              speed: speedBps >= 1048576 ? `${(speedBps / 1048576).toFixed(2)}MiB/s`
                : speedBps >= 1024 ? `${(speedBps / 1024).toFixed(1)}KiB/s`
                : `${Math.round(speedBps)}B/s`,
              eta,
              status: 'downloading',
            });
          }
        });
        response.pipe(fileStream);
        fileStream.on('finish', () => {
          if (cancelled) {
            try { fs.unlinkSync(filePath); } catch (_) { /* already gone */ }
            reject(new Error('download cancelled'));
            return;
          }
          fileStream.close(() => resolve({ filePath, status: 'done' }));
        });
        response.on('error', (err) => {
          if (!cancelled) reject(err);
        });
        fileStream.on('error', (err) => {
          if (!cancelled) reject(err);
        });
      });
      req.on('error', (err) => {
        if (!cancelled) reject(err);
      });
    };

    try {
      fs.mkdirSync(outDir, { recursive: true });
    } catch (err) {
      reject(err);
      return;
    }
    fetchOnce(url, 5);
  });

  return makeHandle(null, promise,
    () => { paused = true; if (res) res.pause(); return true; },
    () => { paused = false; if (res) res.resume(); return true; },
    () => {
      cancelled = true;
      try { if (req) req.destroy(); } catch (_) { /* ignore */ }
      try { if (res) res.destroy(); } catch (_) { /* ignore */ }
      try { if (fileStream) fileStream.close(); } catch (_) { /* ignore */ }
      try { fs.unlinkSync(filePath); } catch (_) { /* partial may not exist */ }
      return true;
    });
}

/**
 * Download a video/audio URL with yt-dlp (or plain HTTPS when
 * args.formatId === 'direct').
 *
 * @param {object} args - { url, formatId?, format?, quality?, outDir, filename? }
 *   `formatId` (a concrete yt-dlp format id from getFormats) wins over the
 *   quality/format selector when present. `filename` is used as the output
 *   template; its extension is replaced with yt-dlp's `%(ext)s` so the real
 *   container/extension is honoured (e.g. .mp3 after audio extraction).
 * @param {function} onProgress - called with { percent, speed, eta, status }
 *   where status is 'downloading' | 'merging' | 'extracting' | 'done'.
 * @returns {{ child, promise, pause, resume, cancel }}
 *   `promise` resolves to { filePath, status: 'done' }.
 *   `pause()` sends SIGSTOP to the yt-dlp child, `resume()` SIGCONT,
 *   `cancel()` sends SIGKILL and deletes *.part partial files.
 */
function download(args, onProgress) {
  if (!args || !args.url) throw new Error('download: args.url is required');
  if (!args.outDir) throw new Error('download: args.outDir is required');

  const outDir = args.outDir;
  const filename = args.filename ? sanitizeFilename(args.filename) : '%(title)s.%(ext)s';

  if (args.formatId === 'direct') {
    return directDownload({ url: args.url, outDir, filename }, onProgress);
  }

  const binary = findYtDlp();
  if (!binary) {
    const promise = Promise.reject(new Error(
      'yt-dlp was not found. Install it (see install.sh) or place the binary in ~/.local/bin/yt-dlp.'
    ));
    // Keep the handle shape so callers can always call .cancel() safely.
    return makeHandle(null, promise, () => false, () => false, () => true);
  }

  let formatString;
  let extraArgs = [];
  if (args.formatId) {
    formatString = String(args.formatId);
    if (String(args.format || 'mp4').toLowerCase() === 'mp3') {
      extraArgs = ['--extract-audio', '--audio-format', 'mp3'];
    }
  } else {
    const selector = buildFormatSelector(args.quality, args.format);
    formatString = selector.format;
    extraArgs = selector.extraArgs;
  }

  // Output template: keep the caller's filename, let yt-dlp fill the real ext.
  const outputTemplate = filename.includes('%(ext)s')
    ? path.join(outDir, filename)
    : path.join(outDir, filename.replace(/\.[A-Za-z0-9]+$/, '') + '.%(ext)s');

  const ytArgs = [
    '--newline',
    '--progress',
    '--progress-template', PROGRESS_TEMPLATE,
    '--no-playlist',
    '-o', outputTemplate,
    '-f', formatString,
    ...extraArgs,
  ];
  if (String(args.format || 'mp4').toLowerCase() === 'mp4' && !extraArgs.includes('--extract-audio')) {
    ytArgs.push('--merge-output-format', 'mp4');
  }
  ytArgs.push(args.url);

  const baseName = path.basename(outputTemplate).replace(/\.%\(ext\)s$/, '');
  let child = null;
  let cancelled = false;

  const promise = new Promise((resolve, reject) => {
    try {
      fs.mkdirSync(outDir, { recursive: true });
    } catch (err) {
      reject(err);
      return;
    }

    child = spawn(binary, ytArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '';
    let stderrTail = '';
    let lastDestination = '';
    let finished = false;

    const emit = (update) => {
      if (typeof onProgress === 'function' && update) {
        try { onProgress(update); } catch (_) { /* progress callback must never kill the download */ }
      }
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        const parsed = parseProgressLine(line);
        if (parsed) {
          if (parsed.destination) lastDestination = parsed.destination;
          emit(parsed);
        }
      }
    });
    // yt-dlp writes progress to stdout with --newline; keep stderr for errors.
    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000);
      const line = chunk.toString('utf8');
      const parsed = parseProgressLine(line);
      if (parsed) {
        if (parsed.destination) lastDestination = parsed.destination;
        emit(parsed);
      }
    });
    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      reject(new Error(`download: failed to run yt-dlp: ${err.message}`));
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      if (cancelled) {
        reject(new Error('download cancelled'));
        return;
      }
      if (code !== 0) {
        const detail = stderrTail.trim().split('\n').slice(-3).join(' ') || `yt-dlp exited with code ${code}`;
        reject(new Error(`download failed: ${detail}`));
        return;
      }
      emit({ percent: 100, speed: '', eta: '', status: 'done' });
      // Prefer the Destination yt-dlp actually reported; fall back to the
      // template with the extension yt-dlp would have produced.
      let filePath = lastDestination || '';
      if (!filePath || !fs.existsSync(filePath)) {
        const ext = String(args.format || 'mp4').toLowerCase() === 'mp3' ? 'mp3'
          : String(args.format || 'mp4').toLowerCase() === 'webm' ? 'webm' : 'mp4';
        const guessed = path.join(outDir, `${baseName}.${ext}`);
        filePath = fs.existsSync(guessed) ? guessed : (lastDestination || guessed);
      }
      resolve({ filePath, status: 'done' });
    });
  });

  return makeHandle(child, promise,
    () => {
      if (!child || child.killed) return false;
      try { child.kill('SIGSTOP'); return true; } catch (_) { return false; }
    },
    () => {
      if (!child || child.killed) return false;
      try { child.kill('SIGCONT'); return true; } catch (_) { return false; }
    },
    () => {
      cancelled = true;
      if (child && !child.killed) {
        try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
      }
      deletePartials(outDir, baseName);
      return true;
    });
}

module.exports = {
  findYtDlp,
  getFormats,
  buildFormatSelector,
  download,
  parseProgressLine,
  sanitizeFilename,
  QUALITY_FORMATS,
};
