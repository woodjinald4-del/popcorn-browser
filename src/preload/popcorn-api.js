'use strict';

/**
 * popcorn-api.js — the `window.popcorn` API for PopCorn extensions
 * (webview preload). Inlined into src/preload/webview-preload.js by
 * scripts/build-preload.js (section 5), AFTER video-detect.js — the
 * top-level `ipcRenderer` const from video-detect.js is already in scope;
 * this file must NOT redeclare it. Everything below runs inside one IIFE.
 *
 * HOW IT WORKS
 * -----------
 * The preload runs in an isolated world: setting `window.popcorn` here
 * would be invisible to the page (and to content scripts, which run in
 * the page's main world). So the preload injects the API as a <script>
 * element at document-start; that script runs in the main world and
 * defines `window.popcorn`. The shim and the preload talk through DOM
 * CustomEvents (`__popcorn_api_request` / `__popcorn_api_response`,
 * which cross worlds because they share the DOM), and the preload talks
 * to the browser UI through ipcRenderer.sendToHost('popcorn-api', ...).
 * The host answers via webview.send('popcorn-api-response', ...).
 *
 * API (v0.3.0):
 *  - popcorn.runtime.id — the id of the extension whose content script
 *    is currently running (set by main before injecting the script).
 *  - popcorn.storage.local.get(keys) / .set(items) / .remove(keys)
 *    — Promise-based, per-extension JSON storage in the main process.
 *    NOT encrypted: extensions must not store secrets here.
 *  - popcorn.tabs.create({ url }) — open a URL in a new browser tab.
 *
 * Content scripts are injected by main (executeJavaScript) only for
 * extensions whose content_scripts `matches` glob the page URL, and only
 * when the extension is enabled. See src/popcorn-extensions/index.js.
 */

(function () {
  // ---- bridge: page-world CustomEvents <-> host IPC -----------------------
  try {
    window.addEventListener('__popcorn_api_request', function (e) {
      try {
        if (e && e.detail) ipcRenderer.sendToHost('popcorn-api', e.detail);
      } catch (_) {
        /* host gone */
      }
    });
  } catch (_) {
    /* ignore */
  }

  try {
    ipcRenderer.on('popcorn-api-response', function (_event, payload) {
      try {
        window.dispatchEvent(
          new CustomEvent('__popcorn_api_response', { detail: payload || {} }),
        );
      } catch (_) {
        /* ignore */
      }
    });
  } catch (_) {
    /* host messaging unavailable */
  }

  // ---- main-world shim, injected as a <script> at document-start ---------
  // NOTE: this source runs in the PAGE's main world. It must not contain
  // the literal string "</script" (it would close the injected element)
  // and must not use backticks or ${...} (it lives inside a template
  // literal below).
  var SHIM_SOURCE = [
    '(function () {',
    '  if (window.popcorn) return;',
    '  var pending = {};',
    '  var seq = 0;',
    '  window.addEventListener("__popcorn_api_response", function (e) {',
    '    var d = (e && e.detail) || {};',
    '    var p = pending[d.requestId];',
    '    if (!p) return;',
    '    delete pending[d.requestId];',
    '    if (d.error) p.reject(new Error(d.error));',
    '    else p.resolve(d.result);',
    '  });',
    '  function call(method, args) {',
    '    return new Promise(function (resolve, reject) {',
    '      var id = "r" + (++seq) + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);',
    '      pending[id] = { resolve: resolve, reject: reject };',
    '      window.dispatchEvent(new CustomEvent("__popcorn_api_request", { detail: {',
    '        requestId: id,',
    '        method: method,',
    '        args: args || {},',
    '        extensionId: window.__popcornExtensionId || null',
    '      }}));',
    '    });',
    '  }',
    '  window.popcorn = {',
    '    runtime: { id: null, version: "0.3.0" },',
    '    storage: { local: {',
    '      get: function (keys) { return call("storage.local.get", { keys: keys }); },',
    '      set: function (items) { return call("storage.local.set", { items: items }); },',
    '      remove: function (keys) { return call("storage.local.remove", { keys: keys }); }',
    '    }},',
    '    tabs: {',
    '      create: function (opts) { return call("tabs.create", opts || {}); }',
    '    }',
    '  };',
    '})();',
  ].join('\n');

  function injectShim() {
    try {
      if (window.__popcornShimInjected) return;
      window.__popcornShimInjected = true;
      var s = document.createElement('script');
      s.textContent = SHIM_SOURCE;
      var parent = document.head || document.documentElement;
      if (!parent) return;
      parent.appendChild(s);
      if (s.parentNode) s.parentNode.removeChild(s);
    } catch (_) {
      /* a page that blocks script injection simply has no popcorn API */
    }
  }

  if (document.documentElement) {
    injectShim();
  } else {
    document.addEventListener('DOMContentLoaded', injectShim);
  }
})();
