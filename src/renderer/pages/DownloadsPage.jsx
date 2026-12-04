import React, { useState } from 'react';
import DownloadManager from '../components/DownloadManager.jsx';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'downloading', label: 'Downloading' },
  { value: 'done', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
];

function matchesFilter(job, filter) {
  if (filter === 'all') return true;
  if (filter === 'downloading') {
    return job.status === 'downloading' || job.status === 'queued' || job.status === 'paused';
  }
  if (filter === 'done') return job.status === 'done';
  if (filter === 'failed') return job.status === 'failed' || job.status === 'cancelled';
  return true;
}

export default function DownloadsPage({
  jobs,
  downloadDir,
  onRetry,
  onOpenFolder,
  onOpenFile,
  onCancel,
  onPause,
  onResume,
  onRemove,
  onDeleteFile,
  onClearCompleted,
  onOpenDownloadsFolder,
}) {
  const [filter, setFilter] = useState('all');
  const list = jobs || [];
  const visible = list.filter((job) => matchesFilter(job, filter));
  const completedCount = list.filter((job) => job.status === 'done').length;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-zinc-950">
      <div className="border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">Downloads</h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {list.length} job{list.length === 1 ? '' : 's'} · progress updates
              live from the downloader.
            </p>
          </div>
          <button
            type="button"
            onClick={onClearCompleted}
            disabled={completedCount === 0}
            className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            Clear completed ({completedCount})
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                filter === f.value
                  ? 'bg-amber-500 text-white'
                  : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="min-w-0 truncate">
            Folder: {downloadDir && downloadDir.trim() ? downloadDir : 'OS default Downloads folder'}
          </span>
          <button
            type="button"
            onClick={onOpenDownloadsFolder}
            className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            Open folder
          </button>
        </div>

        <p className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          DRM-protected content (Netflix, Disney+, and similar streaming services) cannot be
          downloaded. Support for other sites depends on yt-dlp — if a video will not
          download, the site may block it or need a newer yt-dlp.
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <DownloadManager
          jobs={visible}
          onRetry={onRetry}
          onOpenFolder={onOpenFolder}
          onOpenFile={onOpenFile}
          onCancel={onCancel}
          onPause={onPause}
          onResume={onResume}
          onRemove={onRemove}
          onDeleteFile={onDeleteFile}
        />
      </div>
    </div>
  );
}
