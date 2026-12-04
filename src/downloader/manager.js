'use strict';

/**
 * DownloadManager — queue + history for PopCorn Browser downloads.
 *
 * Store interface (injected by main, so this module never touches the
 * filesystem store directly):
 *
 *   new DownloadManager({
 *     storeGet: (key) => value,        // e.g. (key) => store.get(key)
 *     storeSet: (key, value) => {},    // e.g. (key, value) => store.set(key, value)
 *     downloadDir: '/path/to/Downloads', // optional; defaults to the OS Downloads folder
 *     maxConcurrent: 2,                // optional; ARCHITECTURE.md caps at 2
 *   })
 *
 * `storeGet` / `storeSet` are optional: without them jobs live only in
 * memory for the session. Both may return a value or a Promise; a Promise
 * from storeGet is awaited for the initial load, a Promise from storeSet
 * is fire-and-forget (a rejection is swallowed so a store failure never
 * crashes a download). The store key used is `downloads`, matching the
 * ARCHITECTURE.md data-store contract; main injects the JSON store from
 * src/main/store.js.
 *
 * Job record:
 *   { id, url, title, thumbnail, duration, quality, format, formatId,
 *     outDir, filename, filePath, status, percent, speed, eta, error,
 *     createdAt }
 *   status: queued | downloading | paused | done | failed | cancelled
 *
 * Concurrency: at most `maxConcurrent` jobs run at once (default 2).
 * A paused job keeps its slot (its yt-dlp child is SIGSTOPped, not
 * killed), so pausing does not let a third job start in its place.
 *
 * Events: 'progress' { jobId, percent, speed, eta, status, filename }
 *         'job'      (full job record, on every status/field change)
 */

const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { download, findYtDlp, sanitizeFilename } = require('./yt-dlp');
const ffmpeg = require('./ffmpeg');

const STORE_KEY = 'downloads';
const DEFAULT_MAX_CONCURRENT = 2;

function makeId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `dl-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
}

function defaultDownloadDir() {
  try {
    // eslint-disable-next-line global-require
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') return app.getPath('downloads');
  } catch (_) {
    // Not running inside Electron (e.g. unit test) — fall through.
  }
  return path.join(os.homedir(), 'Downloads');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

class DownloadManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.storeGet = typeof options.storeGet === 'function' ? options.storeGet : null;
    this.storeSet = typeof options.storeSet === 'function' ? options.storeSet : null;
    this.downloadDir = options.downloadDir || defaultDownloadDir();
    // Concurrency comes from Settings (2–3, default 2); clamp to 1–3.
    this.maxConcurrent = Number.isInteger(options.maxConcurrent) && options.maxConcurrent > 0
      ? Math.min(3, Math.max(1, options.maxConcurrent))
      : DEFAULT_MAX_CONCURRENT;
    this.jobs = [];
    this.active = new Map(); // jobId -> { handle, wasDownloading }
    this._lastSaveAt = 0;
    this._loadJobs();
  }

  /** Apply live settings changes (download dir, concurrency 1–3). */
  setOptions(options = {}) {
    if (typeof options.downloadDir === 'string' && options.downloadDir.trim()) {
      this.downloadDir = options.downloadDir.trim();
    }
    if (Number.isInteger(options.maxConcurrent) && options.maxConcurrent > 0) {
      this.maxConcurrent = Math.min(3, Math.max(1, options.maxConcurrent));
      this._pump();
    }
  }

  _loadJobs() {
    if (!this.storeGet) return;
    let stored;
    try {
      stored = this.storeGet(STORE_KEY);
    } catch (_) {
      return;
    }
    const apply = (value) => {
      if (Array.isArray(value)) {
        // Jobs left 'downloading' by a previous crashed session can never
        // resume (their child process is gone): mark them failed so the
        // user can retry them instead of seeing a stuck progress bar.
        this.jobs = value.map((job) => (
          job.status === 'downloading' || job.status === 'paused'
            ? { ...job, status: 'failed', error: 'Interrupted by app restart — retry to download again.' }
            : job
        ));
      }
    };
    if (stored && typeof stored.then === 'function') {
      stored.then(apply).catch(() => { /* keep empty job list */ });
    } else {
      apply(stored);
    }
  }

  _save() {
    if (!this.storeSet) return;
    try {
      const result = this.storeSet(STORE_KEY, this.jobs);
      if (result && typeof result.catch === 'function') {
        result.catch(() => { /* store failure must not crash downloads */ });
      }
    } catch (_) { /* store failure must not crash downloads */ }
  }

  _saveThrottled() {
    const now = Date.now();
    if (now - this._lastSaveAt < 500) return;
    this._lastSaveAt = now;
    this._save();
  }

  _emit(job) {
    const payload = {
      jobId: job.id,
      percent: job.percent,
      speed: job.speed,
      eta: job.eta,
      status: job.status,
      filename: job.filename,
    };
    this.emit('progress', payload);
    this.emit('job', { ...job });
  }

  _find(id) {
    return this.jobs.find((job) => job.id === id) || null;
  }

  /** Deep copy of the job list (newest first is the caller's choice; stored order is kept). */
  list() {
    return JSON.parse(JSON.stringify(this.jobs));
  }

  getJob(id) {
    const job = this._find(id);
    return job ? JSON.parse(JSON.stringify(job)) : null;
  }

  /**
   * Queue a download. `jobInput`:
   *   { url, title?, thumbnail?, duration?, quality?, format?, formatId?,
   *     outDir?, filename? }
   * `quality` is 'best'|'1080p'|'720p'|'480p'|'360p'|'144p'|'4K';
   * `format` is 'mp4'|'mp3'|'webm'; `formatId` is a concrete yt-dlp format
   * id from lb.dl.getFormats (or 'direct' for a plain file URL).
   * Returns the new job id (string).
   */
  start(jobInput) {
    if (!jobInput || !jobInput.url) throw new Error('start: job.url is required');
    const quality = String(jobInput.quality || 'best').toLowerCase();
    const format = String(jobInput.format || 'mp4').toLowerCase();
    const title = (jobInput.title || '').trim();
    const filename = sanitizeFilename(
      jobInput.filename || title || path.basename(new URL(jobInput.url).pathname) || 'download'
    );
    const job = {
      id: makeId(),
      url: jobInput.url,
      title,
      thumbnail: jobInput.thumbnail || '',
      duration: typeof jobInput.duration === 'number' ? jobInput.duration : null,
      quality,
      format,
      formatId: jobInput.formatId || null,
      outDir: jobInput.outDir || this.downloadDir,
      filename,
      filePath: '',
      status: 'queued',
      percent: 0,
      speed: '',
      eta: '',
      size: null, // bytes, filled in when the file lands on disk
      error: null,
      createdAt: Date.now(),
    };
    this.jobs.push(job);
    this._save();
    this._emit(job);
    this._pump();
    return job.id;
  }

  _pump() {
    while (this.active.size < this.maxConcurrent) {
      const next = this.jobs.find((job) => job.status === 'queued');
      if (!next) return;
      // _runJob is async; mark the slot synchronously so the loop counts it.
      this.active.set(next.id, { handle: null, wasDownloading: false });
      this._runJob(next).catch(() => { /* _runJob already records the failure */ });
    }
  }

  async _runJob(job) {
    job.status = 'downloading';
    job.percent = 0;
    job.speed = '';
    job.eta = '';
    job.error = null;
    this._save();
    this._emit(job);

    const entry = this.active.get(job.id);
    const isDirect = job.formatId === 'direct';

    if (!isDirect && !findYtDlp()) {
      this._finishWithError(job, 'yt-dlp was not found. Install it (see install.sh) or place the binary in ~/.local/bin/yt-dlp.');
      return;
    }

    let handle;
    try {
      handle = download({
        url: job.url,
        formatId: job.formatId,
        format: job.format,
        quality: job.quality,
        outDir: job.outDir,
        filename: job.filename,
      }, (update) => {
        if (job.status === 'cancelled') return;
        if (typeof update.percent === 'number') job.percent = Math.max(0, Math.min(100, update.percent));
        if (typeof update.speed === 'string') job.speed = update.speed;
        if (typeof update.eta === 'string') job.eta = update.eta;
        if (update.status === 'merging' || update.status === 'extracting') {
          job.percent = Math.max(job.percent, 99);
        }
        this._saveThrottled();
        this._emit(job);
      });
    } catch (err) {
      this._finishWithError(job, err.message);
      return;
    }

    if (entry) entry.handle = handle;
    else this.active.set(job.id, { handle, wasDownloading: false });

    try {
      const result = await handle.promise;
      if (job.status === 'cancelled') {
        // Cancel won the race while the promise was settling (e.g. a
        // direct download whose stream finished as it was destroyed):
        // keep 'cancelled', never overwrite it with 'done'.
      } else {
        job.filePath = result.filePath || '';
        // Merge step: if yt-dlp left separate video/audio files next to the
        // output (video-only format id + separate audio), combine them.
        const merged = await this._maybeMerge(job);
        if (merged) job.filePath = merged;
        job.status = 'done';
        job.percent = 100;
        job.speed = '';
        job.eta = '';
        // Per-job size, when the file is on disk.
        try {
          if (job.filePath && fs.existsSync(job.filePath)) {
            job.size = fs.statSync(job.filePath).size;
          }
        } catch (_) { /* size stays null */ }
      }
    } catch (err) {
      if (job.status === 'cancelled' || /cancelled/i.test(err.message || '')) {
        job.status = 'cancelled';
        job.error = null;
      } else {
        this._finishWithError(job, err.message);
        return;
      }
    } finally {
      this.active.delete(job.id);
    }

    this._save();
    this._emit(job);
    this._pump();
  }

  _finishWithError(job, message) {
    job.status = 'failed';
    job.error = message || 'Download failed';
    job.speed = '';
    job.eta = '';
    this.active.delete(job.id);
    this._save();
    this._emit(job);
    this._pump();
  }

  /**
   * If the output directory contains separate `<base>.video.*` /
   * `<base>.audio.*` (or `<base>.fNNN.*`) parts for this job, merge them
   * with ffmpeg into `<base>.<video ext>` and delete the parts.
   * Returns the merged path, or null when there was nothing to merge.
   */
  async _maybeMerge(job) {
    if (!job.filePath || job.format === 'mp3') return null;
    if (!ffmpeg.hasFfmpeg()) return null;
    const base = job.filePath.replace(/\.[^.]+$/, '');
    const baseName = path.basename(base);
    let entries;
    try {
      entries = fs.readdirSync(job.outDir);
    } catch (_) {
      return null;
    }
    const partRe = new RegExp(`^${escapeRegExp(baseName)}\\.(?:video|audio|f\\d+)\\.(\\w+)$`);
    let videoPart = null;
    let audioPart = null;
    for (const entry of entries) {
      const m = entry.match(partRe);
      if (!m) continue;
      if (entry.includes('.video.') || /\.f\d+\./.test(entry) && !videoPart) videoPart = path.join(job.outDir, entry);
      if (entry.includes('.audio.')) audioPart = path.join(job.outDir, entry);
    }
    // A lone .fNNN part is a video part; an audio part is only useful with one.
    if (!videoPart || !audioPart) return null;
    const videoExt = path.extname(videoPart).slice(1) || 'mp4';
    const outPath = `${base}.${videoExt}`;
    try {
      await ffmpeg.merge(videoPart, audioPart, outPath);
    } catch (_) {
      return null;
    }
    for (const part of [videoPart, audioPart]) {
      try { fs.unlinkSync(part); } catch (_) { /* best effort */ }
    }
    if (job.filePath !== outPath) {
      try { fs.unlinkSync(job.filePath); } catch (_) { /* output may not exist separately */ }
    }
    return outPath;
  }

  /**
   * Pause a job. A downloading job is SIGSTOPped in place (yt-dlp keeps
   * its partial file, so resume continues the same transfer); a queued
   * job is simply held. Returns true when the job was found.
   */
  pause(id) {
    const job = this._find(id);
    if (!job) return false;
    if (job.status === 'downloading') {
      const entry = this.active.get(id);
      if (entry && entry.handle) entry.handle.pause();
      job.status = 'paused';
    } else if (job.status === 'queued') {
      job.status = 'paused';
    } else {
      return false;
    }
    this._save();
    this._emit(job);
    return true;
  }

  /**
   * Resume a paused job: SIGCONT for a job whose child is still alive,
   * otherwise re-queue it so _pump restarts it from the top of the queue
   * (yt-dlp resumes into the existing partial file where supported).
   * Returns true when the job was found.
   */
  resume(id) {
    const job = this._find(id);
    if (!job || job.status !== 'paused') return false;
    const entry = this.active.get(id);
    if (entry && entry.handle) {
      entry.handle.resume();
      job.status = 'downloading';
      this._save();
      this._emit(job);
      return true;
    }
    job.status = 'queued';
    this._save();
    this._emit(job);
    this._pump();
    return true;
  }

  /**
   * Cancel a job: SIGKILL the child and delete its *.part partial files.
   * A queued job is just marked cancelled. Returns true when found.
   */
  cancel(id) {
    const job = this._find(id);
    if (!job) return false;
    if (job.status === 'done' || job.status === 'cancelled') return false;
    const entry = this.active.get(id);
    job.status = 'cancelled';
    job.speed = '';
    job.eta = '';
    if (entry && entry.handle) {
      // _runJob's await will reject with 'download cancelled' and, seeing
      // status === 'cancelled', leave it cancelled and free the slot.
      entry.handle.cancel();
    } else {
      this.active.delete(id);
      this._save();
      this._emit(job);
      this._pump();
    }
    this._save();
    this._emit(job);
    return true;
  }

  /** Re-queue a failed or cancelled job from scratch. Returns true when found. */
  retry(id) {
    const job = this._find(id);
    if (!job) return false;
    if (job.status !== 'failed' && job.status !== 'cancelled') return false;
    job.status = 'queued';
    job.percent = 0;
    job.speed = '';
    job.eta = '';
    job.error = null;
    job.filePath = '';
    this._save();
    this._emit(job);
    this._pump();
    return true;
  }

  /**
   * Open the finished file with the OS default app. Returns true when
   * Electron's shell could be used and the file exists.
   */
  openFile(id) {
    const job = this._find(id);
    if (!job || !job.filePath || !fs.existsSync(job.filePath)) return false;
    let shell;
    try {
      // eslint-disable-next-line global-require
      shell = require('electron').shell;
    } catch (_) {
      return false;
    }
    try {
      shell.openPath(job.filePath);
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Remove a job from the list (cancelling it first if it is active).
   * The file on disk is kept — use deleteFile() to remove that too.
   * Returns true when the job was found.
   */
  remove(id) {
    const job = this._find(id);
    if (!job) return false;
    if (job.status === 'downloading' || job.status === 'queued' || job.status === 'paused') {
      this.cancel(id);
    }
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this._save();
    return true;
  }

  /**
   * Delete the finished file from disk (when it exists) and remove the
   * job from the list. Returns true when the job was found.
   */
  deleteFile(id) {
    const job = this._find(id);
    if (!job) return false;
    if (job.filePath) {
      try { fs.unlinkSync(job.filePath); } catch (_) { /* already gone */ }
    }
    return this.remove(id);
  }

  /**
   * Remove all finished (done) jobs from the list. Files on disk are kept.
   * Returns the number of jobs removed.
   */
  clearCompleted() {
    const before = this.jobs.length;
    this.jobs = this.jobs.filter((job) => job.status !== 'done');
    const removed = before - this.jobs.length;
    if (removed > 0) this._save();
    return removed;
  }

  /**
   * Reveal the finished file in the system file manager (or open the
   * download folder when the file is gone). Returns true when Electron's
   * shell could be used, false otherwise (e.g. outside Electron).
   */
  openFolder(id) {
    const job = this._find(id);
    if (!job) return false;
    let shell;
    try {
      // eslint-disable-next-line global-require
      shell = require('electron').shell;
    } catch (_) {
      return false;
    }
    try {
      if (job.filePath && fs.existsSync(job.filePath)) {
        shell.showItemInFolder(job.filePath);
      } else {
        shell.openPath(job.outDir);
      }
      return true;
    } catch (_) {
      return false;
    }
  }
}

module.exports = { DownloadManager, sanitizeFilename, STORE_KEY };
