'use strict';

/**
 * Reader module for PopCorn Browser (main process).
 *
 * Primary path — main-process extraction (robust, no preload dependency):
 * `extractFromWebContents(webContents)` reads the @mozilla/readability
 * bundle from node_modules at runtime, injects it into the page with
 * `webContents.executeJavaScript`, clones the document, runs Readability
 * and returns a plain JSON-able article object. No network is involved:
 * the Readability source ships with the app.
 *
 * Fallback path — `src/preload/reader.js` exposes the same extraction as
 * `window.__LB_READER__.extract()` inside each webview (the renderer calls
 * it via `webview.executeJavaScript('window.__LB_READER__.extract()')`).
 * Use the fallback when the main path is unavailable (e.g. the tab's
 * webContents cannot be reached from main); prefer the main path because it
 * does not depend on the preload having loaded.
 *
 * Implementation note: Readability.js is a plain CommonJS module — it only
 * assigns `module.exports` and defines no browser global. The injected
 * script therefore creates a fake `module` object, evaluates the bundle
 * source inside the same function scope, takes `module.exports` as the
 * constructor, and returns the parsed article in one self-contained
 * evaluation (functions cannot cross the executeJavaScript boundary, so the
 * whole parse happens inside the page).
 */

const fs = require('fs');

let readabilitySource = null;

/** Resolve the Readability bundle shipped in node_modules. */
function getReadabilitySourcePath() {
  return require.resolve('@mozilla/readability/Readability.js');
}

/** Read (and cache) the Readability bundle source. */
function getReadabilitySource() {
  if (readabilitySource === null) {
    readabilitySource = fs.readFileSync(getReadabilitySourcePath(), 'utf8');
  }
  return readabilitySource;
}

/**
 * Extract the readable article from a tab's webContents.
 *
 * @param {Electron.WebContents} webContents The tab's webContents
 *   (for a `<webview>` tab: `webContents.fromId(webview.getWebContentsId())`).
 * @returns {Promise<{title: string, byline: string, contentHtml: string,
 *   textContent: string} | null>} The article, or null when the page has no
 *   readable article, the page is destroyed, or extraction fails.
 */
async function extractFromWebContents(webContents) {
  if (!webContents || typeof webContents.executeJavaScript !== 'function') {
    return null;
  }
  if (typeof webContents.isDestroyed === 'function' && webContents.isDestroyed()) {
    return null;
  }
  let source;
  try {
    source = getReadabilitySource();
  } catch (err) {
    console.error('Reader: could not read @mozilla/readability bundle:', err);
    return null;
  }

  // Single self-contained script: define the constructor from the bundle,
  // clone the document (Readability mutates its input), parse, return JSON.
  // `document` here is the page's document inside executeJavaScript.
  const script =
    '(function () {\n' +
    '  var module = { exports: {} };\n' +
    '  var exports = module.exports;\n' +
    source +
    '\n' +
    '  var Readability = module.exports;\n' +
    '  try {\n' +
    '    var doc = document.cloneNode(true);\n' +
    '    var article = new Readability(doc).parse();\n' +
    '    if (!article) { return null; }\n' +
    '    return {\n' +
    '      title: article.title || "",\n' +
    '      byline: article.byline || "",\n' +
    '      contentHtml: article.content || "",\n' +
    '      textContent: article.textContent || ""\n' +
    '    };\n' +
    '  } catch (err) {\n' +
    '    return null;\n' +
    '  }\n' +
    '})()';

  try {
    const result = await webContents.executeJavaScript(script, true);
    if (!result || typeof result !== 'object') {
      return null;
    }
    return {
      title: typeof result.title === 'string' ? result.title : '',
      byline: typeof result.byline === 'string' ? result.byline : '',
      contentHtml: typeof result.contentHtml === 'string' ? result.contentHtml : '',
      textContent: typeof result.textContent === 'string' ? result.textContent : '',
    };
  } catch (err) {
    console.error('Reader: extraction failed:', err);
    return null;
  }
}

/**
 * Wire the renderer's reader IPC. Main calls this once, passing the real
 * `ipcMain`.
 *
 * Channel: `lb.reader.extract(tabId)` -> article object or null.
 *
 * `tabId` is the renderer's tab id. By default it is treated as a
 * webContents id (`webContents.fromId(tabId)`). If the renderer's tab ids
 * are not webContents ids, main must pass `options.getWebContentsByTabId`
 * mapping a tab id to its `webContents` (for webview tabs:
 * `webContents.fromId(webview.getWebContentsId())`).
 */
function registerIpc(ipcMain, options) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new Error('registerIpc: ipcMain with .handle() is required.');
  }
  const opts = options || {};
  const resolveWebContents =
    typeof opts.getWebContentsByTabId === 'function'
      ? opts.getWebContentsByTabId
      : (tabId) => {
          const { webContents } = require('electron');
          const id = Number(tabId);
          if (!Number.isFinite(id)) {
            return null;
          }
          try {
            const wc = webContents.fromId(id);
            return wc && !wc.isDestroyed() ? wc : null;
          } catch (_err) {
            return null;
          }
        };

  ipcMain.handle('lb.reader.extract', async (_event, tabId) => {
    const wc = resolveWebContents(tabId);
    if (!wc) {
      return null;
    }
    return extractFromWebContents(wc);
  });
}

module.exports = {
  extractFromWebContents,
  registerIpc,
  getReadabilitySource,
  getReadabilitySourcePath,
};
