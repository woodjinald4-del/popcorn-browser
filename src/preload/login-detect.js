'use strict';

/**
 * login-detect.js — login-form detection + password autofill (webview preload).
 *
 * Inlined into src/preload/webview-preload.js by scripts/build-preload.js
 * (section 4), AFTER video-detect.js — so the top-level `ipcRenderer`
 * const from video-detect.js is already in scope here; this file must NOT
 * redeclare it. Everything below runs inside one IIFE.
 *
 * What it does:
 *  1. Watches the page for a login form (a <form> — or, failing that, the
 *     document — containing an <input type="password">). When one appears
 *     it sends `login-form-found` { origin, hasUsername } to the host, so
 *     the browser UI can offer autofill from the encrypted vault.
 *  2. On submit (form submit event, or Enter inside the password field)
 *     it reads the username + password from the form and sends
 *     `login-detected` { origin, username, password } to the host. The
 *     host (renderer) shows a "Save password?" bar; nothing is saved
 *     without the user confirming, and the password is NEVER written to
 *     any file or log by this script — it travels only over the internal
 *     webview IPC channel to the renderer, which hands it straight to
 *     the vault (src/passwords/vault.js, encrypted at rest).
 *  3. Autofill: the host sends `popcorn-autofill` { username, password }
 *     (via webview.send) and this script fills the fields using the
 *     native value setter + input/change events, so the page's own
 *     JavaScript sees a normal user-like fill. The credentials never
 *     pass through page-world JavaScript strings.
 *
 * Username field: the first visible text/email/username input in the
 * same form as the password field (or the nearest one in the document).
 * Only http(s) pages report; about:/chrome: pages are ignored.
 */

(function () {
  var reportedForms = new WeakSet();
  var lastFoundOrigin = null;

  function isHttpPage() {
    try {
      return /^https?:$/.test(window.location.protocol);
    } catch (_) {
      return false;
    }
  }

  function originOf() {
    try {
      return window.location.origin;
    } catch (_) {
      return '';
    }
  }

  function visible(el) {
    if (!el) return false;
    try {
      if (el.type === 'hidden') return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    } catch (_) {
      return false;
    }
  }

  function passwordFields() {
    var out = [];
    try {
      var list = document.querySelectorAll('input[type="password"]');
      for (var i = 0; i < list.length; i++) {
        if (visible(list[i])) out.push(list[i]);
      }
    } catch (_) {
      /* ignore */
    }
    return out;
  }

  function usernameFieldFor(pw) {
    var scope = (pw && pw.form) || document;
    var candidates = [];
    try {
      candidates = scope.querySelectorAll(
        'input[type="text"], input[type="email"], input:not([type]), input[type="username"]',
      );
    } catch (_) {
      candidates = [];
    }
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el === pw) continue;
      var name = ((el.name || '') + ' ' + (el.id || '') + ' ' + (el.autocomplete || '')).toLowerCase();
      if (/user|email|login|account/.test(name) && visible(el)) return el;
    }
    for (var j = 0; j < candidates.length; j++) {
      if (visible(candidates[j]) && candidates[j] !== pw) return candidates[j];
    }
    return null;
  }

  function reportFormFound() {
    if (!isHttpPage()) return;
    var fields = passwordFields();
    if (fields.length === 0) return;
    var origin = originOf();
    if (origin === lastFoundOrigin) return;
    lastFoundOrigin = origin;
    try {
      ipcRenderer.sendToHost('login-form-found', {
        origin: origin,
        hasUsername: !!usernameFieldFor(fields[0]),
      });
    } catch (_) {
      /* host gone */
    }
  }

  function collectCredentials(pw) {
    var userEl = usernameFieldFor(pw);
    return {
      origin: originOf(),
      username: userEl ? userEl.value || '' : '',
      password: pw ? pw.value || '' : '',
    };
  }

  function reportLogin(pw) {
    if (!isHttpPage() || !pw) return;
    var creds = collectCredentials(pw);
    if (!creds.password) return; // empty password: nothing to save
    try {
      ipcRenderer.sendToHost('login-detected', creds);
    } catch (_) {
      /* host gone */
    }
  }

  function watchForm(form) {
    if (!form || reportedForms.has(form)) return;
    reportedForms.add(form);
    try {
      form.addEventListener('submit', function () {
        var pw = form.querySelector('input[type="password"]');
        reportLogin(pw);
      });
    } catch (_) {
      /* ignore */
    }
  }

  function scan() {
    var fields = passwordFields();
    if (fields.length === 0) return;
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].form) watchForm(fields[i].form);
    }
    reportFormFound();
  }

  // Enter inside a password field submits nothing by itself on pages
  // without a <form> — catch it so the save prompt still appears.
  document.addEventListener('keydown', function (e) {
    if (!e || e.key !== 'Enter') return;
    var t = e.target;
    if (t && t.tagName === 'INPUT' && t.type === 'password') {
      setTimeout(function () {
        reportLogin(t);
      }, 50);
    }
  }, true);

  // Autofill from the host: webview.send('popcorn-autofill', {...}).
  // Uses the native setter so React/framework-controlled inputs pick the
  // change up like a real keystroke.
  try {
    ipcRenderer.on('popcorn-autofill', function (_event, payload) {
      try {
        if (!payload || typeof payload !== 'object') return;
        var fields = passwordFields();
        if (fields.length === 0) return;
        var pw = fields[0];
        var userEl = usernameFieldFor(pw);
        var setter = null;
        try {
          setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype, 'value',
          ).set;
        } catch (_) {
          setter = null;
        }
        function fill(el, value) {
          if (!el || typeof value !== 'string') return;
          try {
            if (setter) setter.call(el, value);
            else el.value = value;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          } catch (_) {
            /* ignore */
          }
        }
        fill(userEl, payload.username || '');
        fill(pw, payload.password || '');
      } catch (_) {
        /* ignore */
      }
    });
  } catch (_) {
    /* host messaging unavailable */
  }

  function boot() {
    scan();
    try {
      var observer = new MutationObserver(function () {
        scan();
      });
      observer.observe(document.documentElement || document, {
        childList: true,
        subtree: true,
      });
    } catch (_) {
      /* MutationObserver unavailable */
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
