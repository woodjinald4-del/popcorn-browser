import { useEffect, useState } from 'react';

const QUALITIES = [
  { value: '144p', label: '144p' },
  { value: '360p', label: '360p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
  { value: '4K', label: '4K' },
  { value: 'best', label: 'Best' },
];

const FORMATS = [
  { value: 'mp4', label: 'MP4' },
  { value: 'mp3', label: 'MP3' },
  { value: 'webm', label: 'WEBM' },
];

// yt-dlp reports 4K streams at 2160p; the dialog's quality values use '4K'.
function qualityLabelFor(value) {
  return value === '4K' ? '2160p' : value;
}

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

function formatSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

/**
 * DownloadDialog — modern centered modal for one detected video.
 * Props: { video, onStart, onClose }
 *   video: { url, title, duration, thumbnail }
 *   onStart({ formatId, quality, format, outDir }) — called on Download.
 *   onClose() — called on cancel / backdrop / Escape.
 *
 * On mount it asks the main process for the real formats via
 * lb.dl.getFormats(video.url) and shows a loading state; if that fails
 * (yt-dlp missing, site unsupported) it falls back to the static quality
 * list and lets the user download anyway — the manager then resolves the
 * quality through the yt-dlp format selector.
 */
export default function DownloadDialog({ video, onStart, onClose }) {
  const [formats, setFormats] = useState(null);
  const [loadingFormats, setLoadingFormats] = useState(true);
  const [formatsError, setFormatsError] = useState('');
  const [quality, setQuality] = useState('best');
  const [format, setFormat] = useState('mp4');
  const [outDir, setOutDir] = useState('');

  useEffect(() => {
    let cancelled = false;

    // Settings defaults (download dir, default quality/format).
    try {
      const result = window.lb && window.lb.settings ? window.lb.settings.get() : null;
      const apply = (settings) => {
        if (cancelled || !settings) return;
        if (settings.downloadDir) setOutDir(settings.downloadDir);
        if (settings.defaultQuality) setQuality(String(settings.defaultQuality));
        if (settings.defaultFormat) setFormat(String(settings.defaultFormat));
      };
      if (result && typeof result.then === 'function') result.then(apply).catch(() => {});
      else apply(result);
    } catch (_) { /* settings are optional */ }

    // Real formats for this URL. For streaming / MSE players (source
    // 'page-video') the media URL is a blob: URL or empty, so ask yt-dlp
    // about the PAGE URL instead — it resolves YouTube, TikTok, etc.
    const lookupUrl = video && video.source === 'page-video'
      ? (video.pageUrl || video.url)
      : (video && video.url);
    const loadFormats = async () => {
      try {
        const getFormats = window.lb && window.lb.dl && window.lb.dl.getFormats;
        if (typeof getFormats !== 'function' || !lookupUrl) {
          throw new Error('Format lookup is unavailable.');
        }
        const info = await getFormats(lookupUrl);
        if (cancelled) return;
        if (info && Array.isArray(info.formats)) setFormats(info.formats);
      } catch (err) {
        if (!cancelled) setFormatsError(err && err.message ? err.message : 'Could not load formats.');
      } finally {
        if (!cancelled) setLoadingFormats(false);
      }
    };
    loadFormats();

    const onKeyDown = (event) => {
      if (event.key === 'Escape' && typeof onClose === 'function') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [video, onClose]);

  // Pick the concrete yt-dlp format id for the current quality/format
  // choice, when the real format list is available. Prefer a combined
  // (video+audio) stream; fall back to the best video-only stream at
  // that height — the manager's selector handles the rest when no id
  // matches (formatId stays undefined and quality/format are used).
  const selectedFormatId = (() => {
    if (!formats || formats.length === 0) return undefined;
    if (format === 'mp3') {
      const audio = formats.find((f) => f.vcodec === 'none' && f.acodec && f.acodec !== 'none');
      return audio ? audio.id : undefined;
    }
    const label = qualityLabelFor(quality);
    if (quality === 'best') {
      const combined = formats.find((f) => f.vcodec !== 'none' && f.acodec !== 'none');
      return combined ? combined.id : undefined;
    }
    const atQuality = formats.filter((f) => f.quality === label);
    const combined = atQuality.find((f) => f.vcodec !== 'none' && f.acodec !== 'none');
    if (combined) return combined.id;
    return atQuality.length > 0 ? atQuality[0].id : undefined;
  })();

  const selectedFormat = formats && selectedFormatId
    ? formats.find((f) => f.id === selectedFormatId)
    : null;

  const handleDownload = () => {
    if (typeof onStart !== 'function') return;
    onStart({
      formatId: selectedFormatId,
      quality,
      format,
      outDir: outDir.trim(),
    });
  };

  const durationText = formatDuration(video && video.duration);
  const title = (video && video.title) || 'Video';
  const isPageVideo = video && video.source === 'page-video';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && typeof onClose === 'function') onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Download video"
        className="w-full max-w-md overflow-hidden rounded-2xl bg-neutral-900 text-neutral-100 shadow-2xl ring-1 ring-white/10"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <h2 className="text-lg font-semibold leading-snug">Download video</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-full px-2 py-0.5 text-xl leading-none text-neutral-400 hover:bg-white/10 hover:text-white"
          >
            &times;
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="flex gap-3">
            {video && video.thumbnail ? (
              <img
                src={video.thumbnail}
                alt=""
                className="h-20 w-32 shrink-0 rounded-lg object-cover bg-neutral-800"
              />
            ) : (
              <div className="flex h-20 w-32 shrink-0 items-center justify-center rounded-lg bg-neutral-800 text-2xl">
                &#127909;
              </div>
            )}
            <div className="min-w-0">
              <p className="line-clamp-2 break-words text-sm font-medium">{title}</p>
              {durationText && (
                <p className="mt-1 text-xs text-neutral-400">Duration: {durationText}</p>
              )}
              {selectedFormat && (
                <p className="mt-1 text-xs text-neutral-400">
                  Selected: {selectedFormat.quality} &middot; {selectedFormat.ext.toUpperCase()}
                  {formatSize(selectedFormat.filesizeApprox || selectedFormat.size)
                    ? ` &middot; ${formatSize(selectedFormat.filesizeApprox || selectedFormat.size)}`
                    : ''}
                </p>
              )}
            </div>
          </div>

          {loadingFormats && (
            <p className="text-xs text-neutral-400">Loading available formats&hellip;</p>
          )}
          {isPageVideo && (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-blue-300">
              This video plays as a stream, so formats are looked up from the page
              address instead of the video file.
            </p>
          )}
          {!loadingFormats && formatsError && (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              {formatsError} Using the standard quality list instead.
            </p>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-neutral-400">
              Quality
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUALITIES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setQuality(option.value)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                    quality === option.value
                      ? 'bg-amber-500 text-white'
                      : 'bg-white/5 text-neutral-300 hover:bg-white/10'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-neutral-400">
              Format
            </label>
            <div className="flex flex-wrap gap-1.5">
              {FORMATS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setFormat(option.value)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                    format === option.value
                      ? 'bg-amber-500 text-white'
                      : 'bg-white/5 text-neutral-300 hover:bg-white/10'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {format === 'mp3' && (
              <p className="mt-1.5 text-xs text-neutral-400">Audio only — the video is converted to MP3.</p>
            )}
            {format === 'webm' && (
              <p className="mt-1.5 text-xs text-neutral-400">
                WebM streams only; if this video has none, the download fails — try MP4 instead.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="dl-outdir" className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-neutral-400">
              Download location
            </label>
            <input
              id="dl-outdir"
              type="text"
              value={outDir}
              onChange={(event) => setOutDir(event.target.value)}
              placeholder="Default Downloads folder"
              className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-amber-500 focus:outline-none"
            />
            <p className="mt-1 text-xs text-neutral-500">Leave empty to use the folder from Settings.</p>
          </div>
        </div>

        <div className="flex gap-2 border-t border-white/10 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-lg bg-white/5 px-4 py-2.5 text-sm font-medium text-neutral-200 hover:bg-white/10"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="flex-1 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-500"
          >
            Download
          </button>
        </div>
      </div>
    </div>
  );
}
