const STATUS_LABELS = {
  queued: 'Queued',
  downloading: 'Downloading',
  paused: 'Paused',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const STATUS_STYLES = {
  queued: 'bg-neutral-500/15 text-neutral-300',
  downloading: 'bg-amber-500/15 text-blue-300',
  paused: 'bg-amber-500/15 text-amber-300',
  done: 'bg-green-500/15 text-green-300',
  failed: 'bg-red-500/15 text-red-300',
  cancelled: 'bg-neutral-500/15 text-neutral-400',
};

const PROGRESS_STYLES = {
  queued: 'bg-neutral-500',
  downloading: 'bg-amber-500',
  paused: 'bg-amber-500',
  done: 'bg-green-500',
  failed: 'bg-red-500',
  cancelled: 'bg-neutral-600',
};

function formatDuration(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function smallButtonClass(disabled) {
  return `rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
    disabled
      ? 'cursor-not-allowed bg-white/5 text-neutral-600'
      : 'bg-white/10 text-neutral-200 hover:bg-white/20'
  }`;
}

function formatSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

/**
 * DownloadManager — queue + history list.
 * Props: { jobs, onRetry, onOpenFolder, onOpenFile, onCancel, onPause,
 *   onResume, onRemove, onDeleteFile }
 *   jobs: array of job records { id, url, title, thumbnail, duration,
 *     quality, format, filename, filePath, status, percent, speed, eta,
 *     size, error }
 *   The callbacks receive the job id: onPause(id), onResume(id),
 *   onCancel(id), onRetry(id), onOpenFolder(id), onOpenFile(id),
 *   onRemove(id), onDeleteFile(id).
 * Buttons are shown per state: downloading -> Pause/Cancel, paused ->
 * Resume/Cancel, queued -> Cancel, failed/cancelled -> Retry, done ->
 * Open file / Open folder / Delete file. Every job also has Remove.
 */
export default function DownloadManager({ jobs, onRetry, onOpenFolder, onOpenFile, onCancel, onPause, onResume, onRemove, onDeleteFile }) {
  const list = Array.isArray(jobs) ? jobs : [];

  if (list.length === 0) {
    return (
      <div className="rounded-xl border border-white/10 bg-neutral-900 p-6 text-center text-sm text-neutral-400">
        No downloads yet. Videos you download from a page will appear here.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {list.map((job) => {
        const status = job.status || 'queued';
        const percent = typeof job.percent === 'number'
          ? Math.max(0, Math.min(100, Math.round(job.percent)))
          : 0;
        const durationText = formatDuration(job.duration);
        return (
          <div
            key={job.id}
            className="rounded-xl border border-white/10 bg-neutral-900 p-3 text-neutral-100"
          >
            <div className="flex gap-3">
              {job.thumbnail ? (
                <img
                  src={job.thumbnail}
                  alt=""
                  className="h-16 w-24 shrink-0 rounded-lg object-cover bg-neutral-800"
                />
              ) : (
                <div className="flex h-16 w-24 shrink-0 items-center justify-center rounded-lg bg-neutral-800 text-xl">
                  &#127909;
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="line-clamp-1 break-words text-sm font-medium">
                    {job.title || job.filename || job.url}
                  </p>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                      STATUS_STYLES[status] || STATUS_STYLES.queued
                    }`}
                  >
                    {STATUS_LABELS[status] || status}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-neutral-400">
                  {job.filename}
                  {job.quality ? ` \u00b7 ${job.quality}` : ''}
                  {job.format ? ` \u00b7 ${job.format.toUpperCase()}` : ''}
                  {durationText ? ` \u00b7 ${durationText}` : ''}
                  {formatSize(job.size) ? ` \u00b7 ${formatSize(job.size)}` : ''}
                </p>

                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className={`h-full rounded-full transition-all ${PROGRESS_STYLES[status] || PROGRESS_STYLES.queued}`}
                    style={{ width: `${status === 'done' ? 100 : percent}%` }}
                  />
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-neutral-400">
                  <span>{status === 'done' ? 100 : percent}%</span>
                  {status === 'downloading' && job.speed && <span>{job.speed}</span>}
                  {status === 'downloading' && job.eta && <span>ETA {job.eta}</span>}
                  {status === 'paused' && <span>Paused at {percent}%</span>}
                  {status === 'failed' && job.error && (
                    <span className="text-red-300">{job.error}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {status === 'downloading' && (
                <>
                  <button type="button" onClick={() => onPause && onPause(job.id)} className={smallButtonClass(false)}>
                    Pause
                  </button>
                  <button type="button" onClick={() => onCancel && onCancel(job.id)} className={smallButtonClass(false)}>
                    Cancel
                  </button>
                </>
              )}
              {status === 'paused' && (
                <>
                  <button type="button" onClick={() => onResume && onResume(job.id)} className={smallButtonClass(false)}>
                    Resume
                  </button>
                  <button type="button" onClick={() => onCancel && onCancel(job.id)} className={smallButtonClass(false)}>
                    Cancel
                  </button>
                </>
              )}
              {status === 'queued' && (
                <button type="button" onClick={() => onCancel && onCancel(job.id)} className={smallButtonClass(false)}>
                  Cancel
                </button>
              )}
              {(status === 'failed' || status === 'cancelled') && (
                <button type="button" onClick={() => onRetry && onRetry(job.id)} className={smallButtonClass(false)}>
                  Retry
                </button>
              )}
              {status === 'done' && (
                <>
                  <button type="button" onClick={() => onOpenFile && onOpenFile(job.id)} className={smallButtonClass(false)}>
                    Open file
                  </button>
                  <button type="button" onClick={() => onOpenFolder && onOpenFolder(job.id)} className={smallButtonClass(false)}>
                    Open folder
                  </button>
                  <button type="button" onClick={() => onDeleteFile && onDeleteFile(job.id)} className={smallButtonClass(false)}>
                    Delete file
                  </button>
                </>
              )}
              <button type="button" onClick={() => onRemove && onRemove(job.id)} className={smallButtonClass(false)}>
                Remove
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
