import React, { useEffect, useRef } from 'react';
import { getLb } from '../lib/lb.js';

// Preload for every webview. ARCHITECTURE.md names two preload files
// (video-detect.js and reader.js), but a <webview> accepts only ONE preload
// attribute, so the preload attribute carries the combined
// webview-preload.js (video detection + reader extraction). Its absolute
// path comes from window.lb.paths; the relative fallback only works when
// running from the project directory (vite dev).
const VIDEO_DETECT_PRELOAD = (() => {
  try {
    const paths = getLb() && getLb().paths;
    if (paths) return paths.webviewPreload || paths.videoDetectPreload || null;
  } catch (_) {
    // fall through
  }
  return null;
})() || 'src/preload/video-detect.js';

/**
 * One Electron <webview> for a tab. Mounted only once the tab has been
 * activated (lazy-load) and unmounted while the tab is suspended, so a
 * suspended tab keeps its {id, url, title, favicon} state but no live
 * webview element. Remounting recreates the webview at the stored URL.
 *
 * Props:
 *  tab            — tab state object {id, url, title, favicon, ...}
 *  partition      — session partition for this tab's profile
 *                   ('persist:main' for Default, 'persist:profile-<id>'
 *                   for other profiles, 'private' for private windows)
 *  onUpdate       — (tabId, patch) => void, merges into tab state
 *  onHistory      — ({url, title}) => void, called on committed navigation
 *  onVideoDetected — (video) => void, from preload 'video-detected'
 *  onDownloadLink — ({url, filename}) => void, from preload 'download-link'
 *  onNavigate — (tabId) => void, main-frame navigation (clears per-tab
 *    detected media in App)
 *  onNewWindow    — (url) => void, target=_blank / window.open
 *  onWebviewReady — (tabId, webviewElement) => void, so App can drive it
 *  onLoginDetected — (tabId, {origin, username, password}) => void, from
 *    the login-detect preload when a login form is submitted
 *  onLoginFormFound — (tabId, {origin, hasUsername}) => void, when a page
 *    shows a password field (autofill offer)
 *  onPopcornApi   — (tabId, payload) => void, window.popcorn.* call from a
 *    PopCorn extension content script
 *  onFoundInPage  — (tabId, result) => void, find-in-page result
 */
export default function WebviewTab({
  tab,
  partition,
  onUpdate,
  onHistory,
  onVideoDetected,
  onDownloadLink,
  onNavigate,
  onNewWindow,
  onWebviewReady,
  onLoginDetected,
  onLoginFormFound,
  onPopcornApi,
  onFoundInPage,
}) {
  const webviewRef = useRef(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv) return;
    mountedRef.current = true;
    if (onWebviewReady) onWebviewReady(tab.id, wv);

    // Lazy-load: only set src on first mount (first activation).
    if (!wv.getAttribute('src')) {
      wv.setAttribute('src', tab.url);
    }

    const syncNavState = () => {
      try {
        onUpdate(tab.id, {
          canGoBack: wv.canGoBack(),
          canGoForward: wv.canGoForward(),
        });
      } catch (e) {
        /* webview not ready yet */
      }
    };

    const onDidNavigate = (e) => {
      onUpdate(tab.id, { url: e.url, loading: false });
      syncNavState();
      if (typeof onNavigate === 'function') onNavigate(tab.id);
    };
    const onDidNavigateInPage = (e) => {
      if (e.isMainFrame) {
        onUpdate(tab.id, { url: e.url });
        syncNavState();
      }
    };
    const onDidFinishLoad = () => {
      onUpdate(tab.id, { loading: false });
      syncNavState();
      try {
        const url = wv.getURL();
        const title = wv.getTitle();
        if (url && /^https?:\/\//i.test(url)) onHistory({ url, title });
      } catch (e) {
        /* ignore */
      }
    };
    const onDidStartLoading = () => onUpdate(tab.id, { loading: true });
    const onDidStopLoading = () => {
      onUpdate(tab.id, { loading: false });
      syncNavState();
    };
    const onPageTitleUpdated = (e) => onUpdate(tab.id, { title: e.title });
    const onPageFaviconUpdated = (e) => {
      if (e.favicons && e.favicons.length > 0) {
        onUpdate(tab.id, { favicon: e.favicons[0] });
      }
    };
    const onDidFailLoad = (e) => {
      if (e.isMainFrame) onUpdate(tab.id, { loading: false });
    };
    const onIpcMessage = (e) => {
      const payload = e.args && e.args[0];
      if (e.channel === 'video-detected' && payload) onVideoDetected(tab.id, payload);
      if (e.channel === 'download-link' && payload) onDownloadLink(payload);
      if (e.channel === 'login-detected' && payload && typeof onLoginDetected === 'function') {
        onLoginDetected(tab.id, payload);
      }
      if (e.channel === 'login-form-found' && payload && typeof onLoginFormFound === 'function') {
        onLoginFormFound(tab.id, payload);
      }
      if (e.channel === 'popcorn-api' && payload && typeof onPopcornApi === 'function') {
        onPopcornApi(tab.id, payload);
      }
    };
    const onFoundInPageEvent = (e) => {
      if (typeof onFoundInPage === 'function') onFoundInPage(tab.id, e.result || null);
    };
    const onNewWindowEvent = (e) => {
      e.preventDefault();
      if (e.url) onNewWindow(e.url);
    };

    wv.addEventListener('did-navigate', onDidNavigate);
    wv.addEventListener('did-navigate-in-page', onDidNavigateInPage);
    wv.addEventListener('did-finish-load', onDidFinishLoad);
    wv.addEventListener('did-start-loading', onDidStartLoading);
    wv.addEventListener('did-stop-loading', onDidStopLoading);
    wv.addEventListener('page-title-updated', onPageTitleUpdated);
    wv.addEventListener('page-favicon-updated', onPageFaviconUpdated);
    wv.addEventListener('did-fail-load', onDidFailLoad);
    wv.addEventListener('ipc-message', onIpcMessage);
    wv.addEventListener('found-in-page', onFoundInPageEvent);
    wv.addEventListener('new-window', onNewWindowEvent);

    return () => {
      mountedRef.current = false;
      wv.removeEventListener('did-navigate', onDidNavigate);
      wv.removeEventListener('did-navigate-in-page', onDidNavigateInPage);
      wv.removeEventListener('did-finish-load', onDidFinishLoad);
      wv.removeEventListener('did-start-loading', onDidStartLoading);
      wv.removeEventListener('did-stop-loading', onDidStopLoading);
      wv.removeEventListener('page-title-updated', onPageTitleUpdated);
      wv.removeEventListener('page-favicon-updated', onPageFaviconUpdated);
      wv.removeEventListener('did-fail-load', onDidFailLoad);
      wv.removeEventListener('ipc-message', onIpcMessage);
      wv.removeEventListener('found-in-page', onFoundInPageEvent);
      wv.removeEventListener('new-window', onNewWindowEvent);
      if (onWebviewReady) onWebviewReady(tab.id, null);
    };
    // Mount once per (re)creation of this webview. tab.id is stable per tab;
    // the component is keyed by tab id + suspension generation in App.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  return (
    <webview
      ref={webviewRef}
      partition={partition || 'persist:main'}
      preload={VIDEO_DETECT_PRELOAD}
      allowpopups="true"
      className="h-full w-full flex-1"
    />
  );
}
