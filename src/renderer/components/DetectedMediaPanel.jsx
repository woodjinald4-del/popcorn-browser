import React from 'react';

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

function sourceLabel(item) {
  switch (item && item.source) {
    case 'page-video':
      return 'Streaming video (page link)';
    case 'network':
      return 'Detected on network';
    case 'performance':
      return 'Detected in page';
    case 'audio-tag':
      return 'Audio';
    case 'video-tag':
      return 'Video';
    case 'button':
      return 'Video';
    default:
      return 'Media';
  }
}

/**
 * DetectedMediaPanel — the IDM-style grabber list for the current page.
 * A small dropdown under the toolbar listing every video/audio detected
 * on the active tab (title, duration, source). Clicking an item opens the
 * download dialog for it; "Open Downloads" goes to the full Downloads
 * page. Non-modal: it closes on outside click / Escape / the X.
 *
 * Props: { items, onPick(item), onOpenDownloads, onClose }
 */
export default function DetectedMediaPanel({ items, onPick, onOpenDownloads, onClose }) {
  const list = Array.isArray(items) ? items : [];
  return (
    <div className="absolute right-2 top-2 z-40 w-96 max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Videos on this page ({list.length})
        </h2>
        <button
          type="button"
          aria-label="Close"
          title="Close"
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          ×
        </button>
      </div>
      <div className="max-h-80 overflow-y-auto p-2">
        {list.length === 0 ? (
          <p className="px-2 py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
            No video or audio detected on this page yet. Play a video and it will
            appear here — or click the download button on the video itself.
          </p>
        ) : (
          list.map((item, i) => {
            const durationText = formatDuration(item.duration);
            const key = `${item.source || ''}|${item.url || ''}|${i}`;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onPick && onPick(item)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                {item.thumbnail ? (
                  <img
                    src={item.thumbnail}
                    alt=""
                    className="h-10 w-16 shrink-0 rounded-md bg-zinc-200 object-cover dark:bg-zinc-800"
                  />
                ) : (
                  <span className="flex h-10 w-16 shrink-0 items-center justify-center rounded-md bg-zinc-200 text-lg dark:bg-zinc-800">
                    {item.mediaType === 'audio' ? '🎵' : '🎬'}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {item.title || item.url || 'Media'}
                  </span>
                  <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {sourceLabel(item)}
                    {durationText ? ` · ${durationText}` : ''}
                  </span>
                </span>
                <span className="shrink-0 text-lg text-blue-600 dark:text-blue-400">⬇</span>
              </button>
            );
          })
        )}
      </div>
      <div className="flex justify-end border-t border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <button
          type="button"
          onClick={onOpenDownloads}
          className="rounded-full px-3 py-1.5 text-xs font-medium text-blue-600 hover:bg-amber-50 dark:text-blue-400 dark:hover:bg-amber-500/10"
        >
          Open Downloads →
        </button>
      </div>
    </div>
  );
}
