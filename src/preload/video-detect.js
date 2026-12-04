'use strict';

/**
 * video-detect.js — preload script injected into EVERY webview.
 *
 * Runs with DOM access but NO Node APIs. The only Electron API used is
 * `ipcRenderer` (from 'electron'), and only `sendToHost` is called, so
 * messages land on the webview's `ipc-message` event in the renderer.
 *
 * What it does:
 *   1. Scans for <video> AND <audio> elements on load and via
 *      MutationObserver (new nodes, src changes), collecting { url,
 *      pageUrl, title, duration, thumbnail, source } and reporting each
 *      URL once per page via `ipcRenderer.sendToHost('video-detected',
 *      payload)`.
 *      Blob: / MSE videos can never be downloaded by their blob: URL, so
 *      they are reported as source 'page-video' with `url` = the PAGE URL
 *      (yt-dlp resolves page URLs for YouTube, TikTok, Facebook, ...).
 *      The blob: URL itself is NEVER offered as a download target.
 *   2. Watches performance resource entries for media fetches (.m3u8 /
 *      .mpd / .mp4 / .webm / .mov / .m4a / videoplayback) and reports
 *      those too. Segment files (.m4s) are skipped — they are fragments
 *      of one stream, not separate videos — and videoplayback URLs are
 *      deduped with their query string stripped, since one video fires
 *      many chunk requests.
 *   3. Injects a floating download button over each detected <video>:
 *      an absolutely positioned div (position: fixed, top-right of the
 *      video's bounding rect, high z-index, semi-transparent until
 *      hover, pointer-events only on the button itself). Clicking it
 *      re-sends 'video-detected' for that video; it never navigates.
 *   4. Shows ONE non-modal download popup per page load when a video
 *      (or audio) is detected: a small card bottom-right with the title
 *      (and thumbnail when available), a Download button, and a small X
 *      to dismiss it. The popup never blocks the page — no backdrop, no
 *      focus theft, pointer events only on the card itself — and once
 *      dismissed it never reappears for that video on that page. The
 *      floating button stays on the video after dismissal, so the user
 *      can still download later; other detected videos are reachable
 *      through the floating button / the detected-media picker in the
 *      toolbar. Clicking Download in the popup re-sends
 *      'video-detected' with source 'popup', which opens the download
 *      dialog in the browser UI.
 *   5. Intercepts clicks on <a> links whose href ends with
 *      .mp4/.mp3/.zip/.apk/.exe/.pdf/.AppImage or that carry a `download`
 *      attribute: preventDefault + sendToHost('download-link', { url, filename }).
 *
 * Everything is guarded in try/catch and the script never touches the
 * page's own DOM structure (buttons/popup live in document.body, never
 * inside the video element), so a failure here can never break the page.
 */

const { ipcRenderer } = require('electron');

(function () {
  'use strict';

  var seenUrls = {}; // dedupe key -> true (per page load)
  var dismissedUrls = {}; // popup-dismissed dedupe key -> true (per page load)
  var videoButtons = new Map(); // video element -> button element
  var BUTTON_CLASS = 'popcorn-dl-btn';
  var POPUP_CLASS = 'popcorn-dl-popup';
  var popupEl = null; // the one visible popup, or null
  var popupShownOnce = false; // at most one popup per page load (no spam)

  function safe(fn) {
    try { fn(); } catch (_) { /* never break the page */ }
  }

  function isUsableUrl(url) {
    return typeof url === 'string' && url.length > 0 && url !== 'about:blank';
  }

  function fileNameFromUrl(url) {
    try {
      var pathname = new URL(url, window.location.href).pathname;
      var name = decodeURIComponent(pathname.split('/').pop() || '');
      return name || 'download';
    } catch (_) {
      return 'download';
    }
  }

  /** Dedupe key: page-video items key on the page URL (one per page);
   *  videoplayback URLs key on the URL without its query string (one
   *  video fires many chunk requests); everything else keys on the URL. */
  function dedupeKey(info) {
    if (info.source === 'page-video') return 'page-video:' + info.pageUrl;
    if (/videoplayback/i.test(info.url)) {
      try { return new URL(info.url, window.location.href).origin
        + new URL(info.url, window.location.href).pathname; } catch (_) { return info.url; }
    }
    return info.url;
  }

  function collectFromMedia(el, kind) {
    var url = '';
    try {
      url = el.currentSrc || el.src || '';
      if (!url) {
        var sources = el.getElementsByTagName('source');
        for (var i = 0; i < sources.length; i++) {
          if (sources[i].src) { url = sources[i].src; break; }
        }
      }
    } catch (_) { url = ''; }
    var duration = null;
    try {
      if (Number.isFinite(el.duration)) duration = el.duration;
    } catch (_) { /* duration unavailable */ }
    var title = '';
    try {
      title = el.getAttribute('title') || document.title || '';
    } catch (_) { title = document.title || ''; }
    var thumbnail = '';
    try { thumbnail = el.poster || ''; } catch (_) { thumbnail = ''; }

    // Blob: / MSE playback (YouTube, TikTok, Facebook, Instagram, ...):
    // currentSrc is a blob: URL or empty while the media actually loads
    // from the player's stream. The blob: URL is undownloadable, so
    // report the PAGE URL as the target (yt-dlp resolves it) and never
    // offer the blob: URL itself.
    var isBlob = url.indexOf('blob:') === 0;
    var hasStream = false;
    try {
      hasStream = !!el.srcObject
        || (typeof MediaSource !== 'undefined' && el.srcObject instanceof MediaSource)
        || (Number.isFinite(el.duration) && el.duration > 0 && el.readyState >= 1);
    } catch (_) { hasStream = false; }
    if (isBlob || (!url && hasStream)) {
      return {
        url: window.location.href,
        pageUrl: window.location.href,
        title: title,
        duration: duration,
        thumbnail: thumbnail,
        source: 'page-video',
        mediaType: kind,
      };
    }
    if (!isUsableUrl(url)) return null;
    return {
      url: url,
      pageUrl: window.location.href,
      title: title,
      duration: duration,
      thumbnail: thumbnail,
      source: kind === 'audio' ? 'audio-tag' : 'video-tag',
      mediaType: kind,
    };
  }

  function report(info, force) {
    if (!info || !isUsableUrl(info.url)) return;
    var key = dedupeKey(info);
    if (!force && seenUrls[key]) return;
    seenUrls[key] = true;
    safe(function () {
      ipcRenderer.sendToHost('video-detected', info);
    });
    return key;
  }

  function scanMedia() {
    safe(function () {
      var videos = document.getElementsByTagName('video');
      for (var i = 0; i < videos.length; i++) {
        var video = videos[i];
        var info = collectFromMedia(video, 'video');
        if (info) {
          var key = report(info, false);
          ensureButton(video, info);
          if (key) maybeShowPopup(info, key, video);
        }
      }
    });
    safe(function () {
      var audios = document.getElementsByTagName('audio');
      for (var j = 0; j < audios.length; j++) {
        var audio = audios[j];
        var ainfo = collectFromMedia(audio, 'audio');
        if (ainfo) {
          var akey = report(ainfo, false);
          if (akey) maybeShowPopup(ainfo, akey, null);
        }
      }
    });
  }

  // ---- Floating download button -------------------------------------------

  function createButton(video, info) {
    var btn = document.createElement('div');
    btn.className = BUTTON_CLASS;
    btn.setAttribute('role', 'button');
    btn.setAttribute('title', 'Download video');
    btn.setAttribute('aria-label', 'Download video');
    // Inline styles only: no stylesheet injection, no layout impact.
    btn.style.cssText = [
      'position: fixed',
      'z-index: 2147483647',
      'width: 32px',
      'height: 32px',
      'border-radius: 50%',
      'background: rgba(0, 0, 0, 0.55)',
      'color: #ffffff',
      'display: flex',
      'align-items: center',
      'justify-content: center',
      'cursor: pointer',
      'opacity: 0.6',
      'pointer-events: auto',
      'transition: opacity 0.15s ease, background 0.15s ease',
      'border: 1px solid rgba(255, 255, 255, 0.35)',
      'box-sizing: border-box',
      'padding: 0',
      'margin: 0',
    ].join(';');
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" '
      + 'stroke="currentColor" stroke-width="2.4" stroke-linecap="round" '
      + 'stroke-linejoin="round" aria-hidden="true">'
      + '<path d="M12 3v12"></path><path d="m6 11 6 6 6-6"></path>'
      + '<path d="M4 21h16"></path></svg>';
    btn.addEventListener('mouseenter', function () {
      safe(function () { btn.style.opacity = '1'; btn.style.background = 'rgba(37, 99, 235, 0.9)'; });
    });
    btn.addEventListener('mouseleave', function () {
      safe(function () { btn.style.opacity = '0.6'; btn.style.background = 'rgba(0, 0, 0, 0.55)'; });
    });
    btn.addEventListener('click', function (event) {
      safe(function () {
        if (event) { event.preventDefault(); event.stopPropagation(); }
        var fresh = collectFromMedia(video, 'video') || info;
        fresh.source = 'button';
        report(fresh, true); // a click always re-reports, even if deduped
      });
    });
    return btn;
  }

  function positionButton(video, btn) {
    safe(function () {
      var rect = video.getBoundingClientRect();
      if (!rect || rect.width < 40 || rect.height < 40) {
        btn.style.display = 'none';
        return;
      }
      // Hide the button when the video is scrolled out of view.
      if (rect.bottom < 0 || rect.top > window.innerHeight
        || rect.right < 0 || rect.left > window.innerWidth) {
        btn.style.display = 'none';
        return;
      }
      btn.style.display = 'flex';
      btn.style.top = Math.max(0, rect.top + 8) + 'px';
      btn.style.left = Math.max(0, rect.right - 40) + 'px';
    });
  }

  function ensureButton(video, info) {
    safe(function () {
      if (videoButtons.has(video)) {
        positionButton(video, videoButtons.get(video));
        return;
      }
      // Only show a button for videos big enough to be real content.
      var rect = video.getBoundingClientRect();
      if (!rect || rect.width < 120 || rect.height < 60) return;
      var btn = createButton(video, info);
      document.body.appendChild(btn);
      videoButtons.set(video, btn);
      positionButton(video, btn);
    });
  }

  function refreshButtons() {
    safe(function () {
      videoButtons.forEach(function (btn, video) {
        if (!document.contains(video)) {
          safe(function () { btn.remove(); });
          videoButtons.delete(video);
          return;
        }
        positionButton(video, btn);
      });
    });
  }

  // ---- Non-modal download popup -------------------------------------------
  // One small card, bottom-right, shown once per page load for the first
  // detected video/audio. Non-modal: no backdrop, no focus theft, pointer
  // events only on the card — the page stays fully usable underneath.
  // X dismisses it and it never comes back for that video on this page;
  // the floating button stays on the video for a later download.

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function hidePopup() {
    safe(function () {
      if (popupEl && popupEl.parentNode) popupEl.parentNode.removeChild(popupEl);
      popupEl = null;
    });
  }

  function maybeShowPopup(info, key, videoEl) {
    safe(function () {
      if (popupEl || popupShownOnce) return; // at most one popup at a time / per page
      if (dismissedUrls[key]) return; // dismissed videos never re-popup
      // Only pop up for real content: a video must be big enough to be
      // content (same >=120x60 gate as the floating button). Audio has
      // no visible size, so it may pop up.
      if (videoEl) {
        var rect = videoEl.getBoundingClientRect();
        if (!rect || rect.width < 120 || rect.height < 60) return;
      }
      if (!document.body) return;
      popupShownOnce = true;

      var card = document.createElement('div');
      card.className = POPUP_CLASS;
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-label', 'Download this video?');
      card.style.cssText = [
        'position: fixed',
        'right: 16px',
        'bottom: 16px',
        'z-index: 2147483647',
        'width: 300px',
        'max-width: calc(100vw - 32px)',
        'background: rgba(24, 24, 27, 0.97)',
        'color: #f4f4f5',
        'border: 1px solid rgba(255, 255, 255, 0.2)',
        'border-radius: 12px',
        'box-shadow: 0 8px 30px rgba(0, 0, 0, 0.5)',
        'padding: 12px',
        'font-family: sans-serif',
        'font-size: 13px',
        'line-height: 1.4',
        'pointer-events: auto',
        'box-sizing: border-box',
      ].join(';');

      var thumb = '';
      if (info.thumbnail) {
        thumb = '<img src="' + escapeHtml(info.thumbnail) + '" alt="" style="width:64px;height:40px;object-fit:cover;border-radius:6px;flex-shrink:0;">';
      } else {
        thumb = '<span style="width:64px;height:40px;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.1);border-radius:6px;font-size:20px;flex-shrink:0;">'
          + (info.mediaType === 'audio' ? '&#127911;' : '&#127909;') + '</span>';
      }
      var title = escapeHtml(info.title || (info.mediaType === 'audio' ? 'Audio' : 'Video'));
      var kind = info.mediaType === 'audio' ? 'Audio detected' : 'Video detected';
      card.innerHTML =
        '<button type="button" aria-label="Close" title="Close" data-popcorn-popup-close="1" '
        + 'style="position:absolute;top:6px;right:8px;width:24px;height:24px;border:none;border-radius:50%;'
        + 'background:transparent;color:#a1a1aa;font-size:16px;line-height:1;cursor:pointer;padding:0;">&times;</button>'
        + '<div style="display:flex;gap:10px;align-items:flex-start;padding-right:22px;">' + thumb
        + '<div style="min-width:0;"><div style="font-weight:600;">' + kind + '</div>'
        + '<div style="margin-top:2px;color:#d4d4d8;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">' + title + '</div></div></div>'
        + '<button type="button" data-popcorn-popup-download="1" '
        + 'style="margin-top:10px;width:100%;border:none;border-radius:8px;background:#2563eb;color:#fff;'
        + 'font-size:13px;font-weight:600;padding:8px 12px;cursor:pointer;">Download</button>';

      card.addEventListener('click', function (event) {
        safe(function () {
          if (!event || !event.target) return;
          if (event.target.closest) {
            var closeBtn = event.target.closest('[data-popcorn-popup-close]');
            var dlBtn = event.target.closest('[data-popcorn-popup-download]');
            if (closeBtn) {
              event.preventDefault();
              event.stopPropagation();
              dismissedUrls[key] = true; // never reappear for this video
              hidePopup();
              return;
            }
            if (dlBtn) {
              event.preventDefault();
              event.stopPropagation();
              dismissedUrls[key] = true; // handled — do not re-popup
              hidePopup();
              var fresh = null;
              if (videoEl) fresh = collectFromMedia(videoEl, 'video');
              var payload = fresh || info;
              payload.source = 'popup';
              report(payload, true); // opens the download dialog in the UI
            }
          }
        });
      });

      document.body.appendChild(card);
      popupEl = card;
    });
  }

  // ---- Performance entries (media fetches) --------------------------------

  var MEDIA_URL_RE = /(\.m3u8|\.mpd|\.mp4|\.webm|\.mov|\.m4a)(\?|#|$)|videoplayback/i;

  function checkPerformanceEntry(entry) {
    safe(function () {
      if (!entry || typeof entry.name !== 'string') return;
      var name = entry.name;
      // Skip stream segments: .m4s files are fragments of one stream,
      // not separate downloadable videos.
      if (/\.m4s(\?|#|$)/i.test(name)) return;
      if (!MEDIA_URL_RE.test(name)) return;
      report({
        url: name,
        pageUrl: window.location.href,
        title: document.title || '',
        duration: null,
        thumbnail: '',
        source: 'performance',
        mediaType: /(\.m4a)(\?|#|$)/i.test(name) ? 'audio' : 'video',
      }, false);
    });
  }

  function scanPerformanceEntries() {
    safe(function () {
      if (!window.performance || !performance.getEntriesByType) return;
      var entries = performance.getEntriesByType('resource') || [];
      for (var i = 0; i < entries.length; i++) checkPerformanceEntry(entries[i]);
    });
    safe(function () {
      if (!window.PerformanceObserver) return;
      var observer = new PerformanceObserver(function (list) {
        var entries = list.getEntries() || [];
        for (var i = 0; i < entries.length; i++) checkPerformanceEntry(entries[i]);
      });
      observer.observe({ entryTypes: ['resource'] });
    });
  }

  // ---- Download-link interception ------------------------------------------

  var DOWNLOAD_EXTS = /\.(mp4|mp3|zip|apk|exe|pdf|appimage)(\?|#|$)/i;

  function onDocumentClick(event) {
    safe(function () {
      if (!event || !event.target) return;
      var anchor = event.target.closest ? event.target.closest('a') : null;
      if (!anchor) return;
      var href = anchor.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#') return;
      var hasDownloadAttr = anchor.hasAttribute('download');
      var url = '';
      try { url = new URL(href, window.location.href).toString(); } catch (_) { return; }
      if (hasDownloadAttr || DOWNLOAD_EXTS.test(url)) {
        event.preventDefault();
        event.stopPropagation();
        var filename = anchor.getAttribute('download') || fileNameFromUrl(url);
        ipcRenderer.sendToHost('download-link', { url: url, filename: filename });
      }
    });
  }

  // ---- Boot -----------------------------------------------------------------

  function init() {
    safe(scanMedia);
    safe(scanPerformanceEntries);
    safe(function () {
      document.addEventListener('click', onDocumentClick, true);
    });
    safe(function () {
      var observer = new MutationObserver(function (mutations) {
        var shouldScan = false;
        for (var i = 0; i < mutations.length; i++) {
          var m = mutations[i];
          if (m.type === 'childList' && (m.addedNodes.length || m.removedNodes.length)) {
            shouldScan = true;
            break;
          }
          if (m.type === 'attributes' && m.target
            && (m.target.tagName === 'VIDEO' || m.target.tagName === 'AUDIO'
              || m.target.tagName === 'SOURCE')) {
            shouldScan = true;
            break;
          }
        }
        if (shouldScan) scanMedia();
      });
      observer.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src'],
      });
    });
    safe(function () {
      // Keep buttons glued to their videos on scroll / resize / layout shifts.
      window.addEventListener('scroll', refreshButtons, { passive: true, capture: true });
      window.addEventListener('resize', refreshButtons, { passive: true });
      setInterval(refreshButtons, 1000);
      // Re-scan periodically: some players set src long after load.
      setInterval(scanMedia, 3000);
      // A video's duration/poster often appear only after metadata loads.
      document.addEventListener('loadedmetadata', function (event) {
        if (event && event.target
          && (event.target.tagName === 'VIDEO' || event.target.tagName === 'AUDIO')) {
          var kind = event.target.tagName === 'AUDIO' ? 'audio' : 'video';
          var info = collectFromMedia(event.target, kind);
          if (info) {
            var key = report(info, false);
            if (kind === 'video') ensureButton(event.target, info);
            if (key) maybeShowPopup(info, key, kind === 'video' ? event.target : null);
          }
        }
      }, true);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
