'use strict';

/**
 * Reader preload for PopCorn Browser webviews (`src/preload/reader.js`).
 *
 * Runs in every `<webview>` tab and exposes:
 *   window.__LB_READER__ = { extract() }
 *
 * `extract()` clones the page document, runs @mozilla/readability on the
 * clone and returns `{ title, byline, contentHtml, textContent }`, or `null`
 * when the page has no readable article or extraction fails. The Readability
 * code is bundled with the app (required from node_modules) — no network is
 * involved.
 *
 * This is the FALLBACK extraction path. The primary path is the main
 * process (`src/reader/index.js` `extractFromWebContents`), which injects
 * Readability into the page itself and does not depend on this preload.
 * The renderer can call either; prefer the main-process IPC
 * `lb.reader.extract(tabId)` and use this only when main cannot reach the
 * tab's webContents.
 *
 * Preload scripts run with Node.js `require` available even though the page
 * itself has `nodeIntegration: false`, so `require('@mozilla/readability')`
 * works here as long as the package is shipped with the app (production
 * dependencies must be included by the packager — see MODULE.md).
 */

let Readability = null;
try {
  // eslint-disable-next-line global-require
  const readabilityModule = require('@mozilla/readability');
  Readability = readabilityModule.Readability || readabilityModule;
} catch (err) {
  console.error('[LB Reader] @mozilla/readability could not be loaded:', err);
  Readability = null;
}

const readerApi = {
  extract: function extract() {
    if (!Readability || typeof document === 'undefined' || !document) {
      return null;
    }
    try {
      // Readability mutates its input document, so parse a clone and leave
      // the live page untouched.
      const doc = document.cloneNode(true);
      const article = new Readability(doc).parse();
      if (!article) {
        return null;
      }
      return {
        title: article.title || '',
        byline: article.byline || '',
        contentHtml: article.content || '',
        textContent: article.textContent || '',
      };
    } catch (err) {
      console.error('[LB Reader] extraction failed:', err);
      return null;
    }
  },
};

// The preload runs in an isolated JavaScript world: a plain
// `window.__LB_READER__ = ...` assignment is NOT visible from the page's
// own world (verified at runtime — executeJavaScript in the page saw
// `typeof window.__LB_READER__ === 'undefined'`). The DOM is shared, but
// JS globals are not. Expose the API through the context bridge so the
// page world (and the main process, via webContents.executeJavaScript)
// can call window.__LB_READER__.extract(). Falls back to a direct
// assignment when the bridge is unavailable.
try {
  const electron = require('electron');
  if (
    electron &&
    electron.contextBridge &&
    typeof electron.contextBridge.exposeInMainWorld === 'function'
  ) {
    electron.contextBridge.exposeInMainWorld('__LB_READER__', readerApi);
  } else {
    window.__LB_READER__ = readerApi;
  }
} catch (_) {
  window.__LB_READER__ = readerApi;
}
