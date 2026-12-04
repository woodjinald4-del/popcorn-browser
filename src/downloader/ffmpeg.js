'use strict';

/**
 * ffmpeg resolution + thin wrappers for PopCorn Browser's downloader.
 *
 * Resolution order:
 *   1. `ffmpeg-static` npm package (bundled binary; see DEPS.md) — its
 *      module export is the absolute path to the binary.
 *   2. A system `ffmpeg` found on PATH (installed by install.sh / the
 *      distro package manager).
 *   3. null — no ffmpeg available; merging and MP3 conversion are then
 *      unavailable and the caller must surface that honestly.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function isExecutable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch (_) {
    return false;
  }
}

function findOnPath(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

/**
 * Resolve the ffmpeg binary path, or null when none is available.
 * The `ffmpeg-static` require is inside try/catch on purpose: the package
 * is optional at runtime (system ffmpeg is a valid fallback), and the
 * require must not crash the app when the package is not installed.
 */
function getFfmpegPath() {
  // Windows: the bundled ffmpeg.exe wins over ffmpeg-static — npm installed
  // ffmpeg-static on Linux, so its binary is a Linux ELF that cannot run
  // on Windows. The exe ships as a win-only extraResource at
  // <resources>/win-tools/ffmpeg.exe (see package.json `win`). Check it
  // first and skip ffmpeg-static entirely on win32 (its path would pass
  // isExecutable inside the asar but fail to spawn).
  if (process.platform === 'win32') {
    const winCandidates = [];
    if (process.resourcesPath) {
      winCandidates.push(path.join(process.resourcesPath, 'win-tools', 'ffmpeg.exe'));
    }
    winCandidates.push(path.join(__dirname, '..', '..', 'build', 'win', 'ffmpeg.exe'));
    for (const candidate of winCandidates) {
      if (isExecutable(candidate)) return candidate;
    }
    return findOnPath('ffmpeg.exe') || findOnPath('ffmpeg');
  }
  try {
    // eslint-disable-next-line global-require
    const staticPath = require('ffmpeg-static');
    if (typeof staticPath === 'string' && staticPath && isExecutable(staticPath)) {
      return staticPath;
    }
    // Some installs report a path that does not exist until the postinstall
    // download ran; fall through to the PATH check in that case.
  } catch (_) {
    // ffmpeg-static is not installed — fall through to system ffmpeg.
  }
  return findOnPath('ffmpeg');
}

/** True when an ffmpeg binary can be resolved. */
function hasFfmpeg() {
  return getFfmpegPath() !== null;
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const binary = getFfmpegPath();
    if (!binary) {
      reject(new Error(
        'ffmpeg was not found. Install it (see install.sh) or add the ffmpeg-static package.'
      ));
      return;
    }
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stdout.on('data', () => { /* ffmpeg progress goes to stderr; ignore stdout */ });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (err) => reject(new Error(`ffmpeg failed to start: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const detail = stderr.trim().split('\n').slice(-3).join(' ') || `exit code ${code}`;
        reject(new Error(`ffmpeg failed: ${detail}`));
      }
    });
  });
}

/**
 * Merge a separate video file and audio file into one container without
 * re-encoding (`-c copy`). Used when yt-dlp was asked for a video-only
 * format and the audio arrived as a second file.
 * Resolves to outPath on success. Throws when either input is missing
 * or ffmpeg fails.
 */
async function merge(videoPath, audioPath, outPath) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error(`merge: video file not found: ${videoPath}`);
  }
  if (!audioPath || !fs.existsSync(audioPath)) {
    throw new Error(`merge: audio file not found: ${audioPath}`);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const args = ['-y', '-i', videoPath, '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-shortest', outPath];
  try {
    await runFfmpeg(args);
  } catch (err) {
    // Fall back to stream mapping without explicit -map (some inputs have
    // no clean video/audio stream split for -map to address).
    await runFfmpeg(['-y', '-i', videoPath, '-i', audioPath, '-c', 'copy', '-shortest', outPath]);
  }
  return outPath;
}

/**
 * Convert any audio/video file to MP3 (libmp3lame, VBR quality 2).
 * Resolves to outPath on success.
 */
async function toMp3(inPath, outPath) {
  if (!inPath || !fs.existsSync(inPath)) {
    throw new Error(`toMp3: input file not found: ${inPath}`);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await runFfmpeg(['-y', '-i', inPath, '-vn', '-c:a', 'libmp3lame', '-q:a', '2', outPath]);
  return outPath;
}

module.exports = {
  getFfmpegPath,
  hasFfmpeg,
  merge,
  toMp3,
};
