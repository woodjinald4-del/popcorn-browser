'use strict';

/**
 * Downloader entry point — what src/main wires into Electron IPC.
 *
 *   const { DownloadManager, registerIpc } = require('../downloader');
 *   const manager = new DownloadManager({
 *     storeGet: (key) => store.get(key),
 *     storeSet: (key, value) => store.set(key, value),
 *   });
 *   registerIpc(ipcMain, manager);
 *
 * IPC channels (handle = renderer invokes, returns a value):
 *   lb.dl.getFormats(url)            -> { formats, title, thumbnail, duration }
 *   lb.dl.start(job)                 -> jobId (string)
 *   lb.dl.pause(jobId)               -> boolean
 *   lb.dl.resume(jobId)              -> boolean
 *   lb.dl.cancel(jobId)              -> boolean
 *   lb.dl.retry(jobId)               -> boolean
 *   lb.dl.openFolder(jobId)          -> boolean
 *   lb.dl.list()                     -> jobs[]
 *
 * Main-process push (renderer subscribes via lb.dl.onProgress):
 *   lb:dl-progress { jobId, percent, speed, eta, status, filename }
 *   sent to every open window's webContents.
 */

const { DownloadManager, sanitizeFilename, STORE_KEY } = require('./manager');
const ytDlp = require('./yt-dlp');
const ffmpeg = require('./ffmpeg');

function broadcastProgress(payload) {
  let BrowserWindow;
  try {
    // eslint-disable-next-line global-require
    BrowserWindow = require('electron').BrowserWindow;
  } catch (_) {
    return; // Not running inside Electron.
  }
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
        win.webContents.send('lb:dl-progress', payload);
      }
    } catch (_) { /* a dead window must not break progress for the others */ }
  }
}

/**
 * Wire the lb.dl.* channels onto an ipcMain and forward the manager's
 * progress events as lb:dl-progress to all windows.
 * Returns an unsubscribe function that removes the progress listener.
 */
function registerIpc(ipcMain, manager) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new Error('registerIpc: ipcMain with .handle() is required');
  }
  if (!manager) throw new Error('registerIpc: a DownloadManager is required');

  ipcMain.handle('lb.dl.getFormats', async (_event, url) => ytDlp.getFormats(url));
  ipcMain.handle('lb.dl.start', async (_event, job) => manager.start(job));
  ipcMain.handle('lb.dl.pause', async (_event, jobId) => manager.pause(jobId));
  ipcMain.handle('lb.dl.resume', async (_event, jobId) => manager.resume(jobId));
  ipcMain.handle('lb.dl.cancel', async (_event, jobId) => manager.cancel(jobId));
  ipcMain.handle('lb.dl.retry', async (_event, jobId) => manager.retry(jobId));
  ipcMain.handle('lb.dl.openFolder', async (_event, jobId) => manager.openFolder(jobId));
  ipcMain.handle('lb.dl.list', async () => manager.list());

  const onProgress = (payload) => broadcastProgress(payload);
  manager.on('progress', onProgress);

  return () => manager.removeListener('progress', onProgress);
}

/** Convenience factory so main does not need to import manager.js directly. */
function createManager(options) {
  return new DownloadManager(options || {});
}

module.exports = {
  DownloadManager,
  createManager,
  registerIpc,
  sanitizeFilename,
  STORE_KEY,
  // yt-dlp helpers
  findYtDlp: ytDlp.findYtDlp,
  getFormats: ytDlp.getFormats,
  buildFormatSelector: ytDlp.buildFormatSelector,
  download: ytDlp.download,
  // ffmpeg helpers
  getFfmpegPath: ffmpeg.getFfmpegPath,
  hasFfmpeg: ffmpeg.hasFfmpeg,
  merge: ffmpeg.merge,
  toMp3: ffmpeg.toMp3,
};
