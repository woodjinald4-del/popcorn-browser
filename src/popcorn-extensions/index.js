'use strict';

/**
 * PopCorn Extensions (v0.3.0) — PopCorn Browser's OWN extension system.
 *
 * WHY A NEW SYSTEM (see POPCORN-EXTENSIONS.md for the full story):
 *  - v0.2.1 used Chrome extensions (`electron-chrome-extensions` +
 *    `electron-chrome-web-store` + the Chrome Web Store). That pulled in
 *    Google's store, Chrome manifest formats, and a large API surface the
 *    browser does not control, and it tied PopCorn's identity to Chrome.
 *  - v0.3.0 replaces it with a small PopCorn-only system: an extension is
 *    a folder with a `popcorn.json` manifest and plain JavaScript content
 *    scripts, running against a small `window.popcorn` API (storage +
 *    tabs + runtime). No Chrome code, no Web Store, no Google account.
 *
 * LOADER RULES (the important part):
 *  - A folder is a PopCorn extension ONLY when it contains a valid
 *    `popcorn.json`. See validatePopcornManifest() for the schema.
 *  - A folder containing `manifest.json` (Chrome format) is REFUSED,
 *    even if it also contains a popcorn.json — a Chrome manifest next to
 *    a PopCorn manifest is ambiguous, and silently accepting Chrome
 *    extensions would defeat the point of the new system. Refused
 *    folders are listed (with the reason) by list(), so the user sees
 *    what was skipped and why instead of wondering.
 *  - `loadUnpacked()` (folder dialog) refuses a manifest.json folder
 *    with a dialog message, and COPIES an accepted folder into the
 *    managed directory `<userData>/popcorn-extensions/<id>/`, so
 *    `remove()` can delete it safely without ever touching the user's
 *    original source folder.
 *
 * CONTENT SCRIPTS:
 *  - `getContentScriptsForUrl(url)` returns the enabled extensions'
 *    content scripts whose `matches` globs match the URL, with their
 *    source code read from disk. Main injects them into the tab webview
 *    (executeJavaScript, document_idle) where the preload-injected
 *    `window.popcorn` shim is already present (see
 *    src/preload/popcorn-api.js).
 *  - Match globs like "star://star/star" (any scheme/host/path),
 *    "https://example.com/star" or "https://star.example.com/star"
 *    — each "*" matches any run of characters including "/" and ".".
 *
 * STORAGE API (popcorn.storage.local): plain JSON per extension under
 * `<userData>/popcorn-extensions-data/<id>.json`. It is NOT encrypted —
 * extensions must not store secrets there (passwords belong in the
 * encrypted vault, src/passwords/vault.js).
 *
 * This module lazy-requires 'electron' (inside the functions that need
 * app/dialog) so the pure parts (validation, glob matching) can be
 * unit-tested with plain Node — see popcorn-extensions.test.js.
 */

const fs = require('fs');
const path = require('path');

const STORE_KEY = 'popcornExtensionsState';
const MANIFEST_FILE = 'popcorn.json';
const CHROME_MANIFEST_FILE = 'manifest.json';

const VALID_PERMISSIONS = new Set(['storage', 'tabs']);

// ---------------------------------------------------------------------------
// Pure helpers (no Electron): validation + URL glob matching.
// ---------------------------------------------------------------------------

/** Escape a glob into a RegExp: `*` -> `.*`, everything else literal. */
function globToRegExp(glob) {
  const escaped = String(glob).replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\*/g, '.*')}$`, 'i');
}

function matchesGlob(url, glob) {
  try {
    return globToRegExp(glob).test(url);
  } catch (_) {
    return false;
  }
}

/**
 * Validate a parsed popcorn.json object. Returns { ok, errors, manifest }.
 * `manifest` is the normalised manifest (defaults filled) when ok.
 */
function validatePopcornManifest(raw, dirName) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['popcorn.json must contain a JSON object'], manifest: null };
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) errors.push('missing "id" (string)');
  else if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) {
    errors.push(`"id" ${JSON.stringify(id)} must be lowercase letters, digits, "-" or "_"`);
  }
  if (dirName && id && id !== dirName) {
    errors.push(`"id" ${JSON.stringify(id)} does not match the folder name ${JSON.stringify(dirName)}`);
  }
  if (typeof raw.name !== 'string' || !raw.name.trim()) errors.push('missing "name" (string)');
  if (typeof raw.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(raw.version)) {
    errors.push('"version" must look like "1.0.0"');
  }
  const permissions = Array.isArray(raw.permissions) ? raw.permissions : [];
  for (const p of permissions) {
    if (!VALID_PERMISSIONS.has(p)) errors.push(`unknown permission ${JSON.stringify(p)}`);
  }
  const contentScripts = Array.isArray(raw.content_scripts) ? raw.content_scripts : [];
  for (let i = 0; i < contentScripts.length; i++) {
    const cs = contentScripts[i];
    if (!cs || typeof cs !== 'object') {
      errors.push(`content_scripts[${i}] must be an object`);
      continue;
    }
    if (!Array.isArray(cs.matches) || cs.matches.length === 0) {
      errors.push(`content_scripts[${i}].matches must be a non-empty array of URL globs`);
    }
    if (!Array.isArray(cs.js) || cs.js.length === 0) {
      errors.push(`content_scripts[${i}].js must be a non-empty array of file names`);
    } else {
      for (const f of cs.js) {
        if (typeof f !== 'string' || f.includes('..') || path.isAbsolute(f)) {
          errors.push(`content_scripts[${i}].js entry ${JSON.stringify(f)} is not a safe relative path`);
        }
      }
    }
  }
  if (errors.length > 0) return { ok: false, errors, manifest: null };
  return {
    ok: true,
    errors: [],
    manifest: {
      id,
      name: raw.name.trim(),
      version: raw.version,
      description: typeof raw.description === 'string' ? raw.description : '',
      permissions: [...new Set(permissions)],
      content_scripts: contentScripts.map((cs) => ({
        matches: cs.matches,
        js: cs.js,
        run_at: cs.run_at === 'document_start' ? 'document_start' : 'document_idle',
      })),
    },
  };
}

/** Read + validate a popcorn.json file. Returns { ok, errors, manifest }. */
function readManifestFile(dirPath, dirName) {
  const file = path.join(dirPath, MANIFEST_FILE);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { ok: false, errors: ['no popcorn.json in this folder'], manifest: null };
    return { ok: false, errors: [`cannot read popcorn.json: ${err.message}`], manifest: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { ok: false, errors: [`popcorn.json is not valid JSON: ${err.message}`], manifest: null };
  }
  return validatePopcornManifest(parsed, dirName);
}

// ---------------------------------------------------------------------------
// Loader (needs the app's userData dir + optional store for disabled list).
// ---------------------------------------------------------------------------

function createPopcornExtensions({ userDataDir, storeGet, storeSet }) {
  if (!userDataDir || typeof userDataDir !== 'string') {
    throw new Error('popcorn-extensions: userDataDir is required');
  }
  const extensionsDir = path.join(userDataDir, 'popcorn-extensions');
  const dataDir = path.join(userDataDir, 'popcorn-extensions-data');
  let disabled = new Set();
  let scanned = null; // { extensions: [...], refused: [...] } | null

  async function loadDisabled() {
    disabled = new Set();
    if (typeof storeGet !== 'function') return;
    try {
      const saved = await storeGet(STORE_KEY);
      if (saved && Array.isArray(saved.disabled)) {
        for (const id of saved.disabled) if (typeof id === 'string') disabled.add(id);
      }
    } catch (_) {
      // a missing/corrupt state file just means "none disabled"
    }
  }

  async function saveDisabled() {
    if (typeof storeSet !== 'function') return;
    try {
      await storeSet(STORE_KEY, { disabled: [...disabled] });
    } catch (_) {
      // persistence is best-effort
    }
  }

  function isDisabled(id) {
    return disabled.has(id);
  }

  /** Scan the managed directory. Returns { extensions, refused }. */
  function scan() {
    const extensions = [];
    const refused = [];
    let names = [];
    try {
      names = fs.readdirSync(extensionsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`[popcorn-ext] cannot list ${extensionsDir}: ${err.message}`);
      names = [];
    }
    for (const name of names) {
      const dirPath = path.join(extensionsDir, name);
      const hasChromeManifest = fs.existsSync(path.join(dirPath, CHROME_MANIFEST_FILE));
      const hasPopcornManifest = fs.existsSync(path.join(dirPath, MANIFEST_FILE));
      if (hasChromeManifest) {
        // Chrome manifest present: REFUSED, even with a popcorn.json next
        // to it — see the module header for why.
        refused.push({
          id: name,
          name,
          reason:
            'Refize: dosye sa a gen yon manifest.json Chrome. PopCorn Browser v0.3.0 ' +
            'pa chaje ekstansyon Chrome ankò — sèlman ekstansyon PopCorn (popcorn.json). ' +
            'Retire manifest.json lan epi mete yon popcorn.json ki valid.',
        });
        continue;
      }
      if (!hasPopcornManifest) {
        refused.push({ id: name, name, reason: 'Pa gen popcorn.json nan dosye sa a.' });
        continue;
      }
      const { ok, errors, manifest } = readManifestFile(dirPath, name);
      if (!ok) {
        refused.push({ id: name, name, reason: `popcorn.json pa valid: ${errors.join('; ')}` });
        continue;
      }
      extensions.push({ ...manifest, path: dirPath, enabled: !isDisabled(manifest.id) });
    }
    extensions.sort((a, b) => a.name.localeCompare(b.name));
    refused.sort((a, b) => a.id.localeCompare(b.id));
    scanned = { extensions, refused };
    return scanned;
  }

  function ensureScanned() {
    if (!scanned) scan();
    return scanned;
  }

  /** Public list: enabled + disabled extensions, plus refused folders. */
  function list() {
    const { extensions, refused } = ensureScanned();
    return {
      extensions: extensions.map((e) => ({
        id: e.id,
        name: e.name,
        version: e.version,
        description: e.description,
        enabled: e.enabled,
        permissions: e.permissions,
        source: 'popcorn',
        icons: {},
      })),
      refused,
      dir: extensionsDir,
    };
  }

  async function enable(id) {
    await loadDisabled();
    if (!disabled.has(id)) return { ok: true, enabled: true };
    disabled.delete(id);
    await saveDisabled();
    scanned = null;
    return { ok: true, enabled: true };
  }

  async function disable(id) {
    await loadDisabled();
    disabled.add(id);
    await saveDisabled();
    scanned = null;
    return { ok: true, enabled: false };
  }

  /**
   * Remove an extension: unload it and delete its folder from the MANAGED
   * directory. The user's original source folder is never touched (a
   * loaded extension is always a copy — see loadUnpacked).
   */
  async function remove(id) {
    await loadDisabled();
    const { extensions } = ensureScanned();
    const ext = extensions.find((e) => e.id === id);
    if (!ext) return { ok: false, error: `Unknown PopCorn extension: ${id}` };
    try {
      fs.rmSync(ext.path, { recursive: true, force: true });
    } catch (err) {
      return { ok: false, error: `Could not delete the extension folder: ${err.message}` };
    }
    disabled.delete(id);
    await saveDisabled();
    scanned = null;
    return { ok: true };
  }

  /**
   * Load an unpacked PopCorn extension from a folder chosen by the user.
   * Returns { ok, id, name, version } or { ok:false, error } / { ok:false,
   * canceled:true }. A Chrome manifest.json folder is REFUSED (never
   * copied, never loaded). The folder is COPIED into the managed
   * directory, so remove() stays safe.
   */
  async function loadUnpacked() {
    let electron;
    try {
      electron = require('electron');
    } catch (_) {
      return { ok: false, error: 'Electron is not available (loadUnpacked needs the app).' };
    }
    const { dialog } = electron;
    const result = await dialog.showOpenDialog({
      title: 'Load unpacked PopCorn extension',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    return loadUnpackedFromPath(result.filePaths[0]);
  }

  function loadUnpackedFromPath(dirPath) {
    const dirName = path.basename(dirPath);
    if (fs.existsSync(path.join(dirPath, CHROME_MANIFEST_FILE))) {
      return {
        ok: false,
        error:
          'Dosye sa a gen yon manifest.json Chrome — PopCorn Browser pa chaje ' +
          'ekstansyon Chrome. Kreye yon popcorn.json (gade POPCORN-EXTENSIONS.md) ' +
          'epi retire manifest.json lan.',
      };
    }
    // The source folder's name does NOT have to match the manifest id
    // (an unpacked source folder can be named anything); the COPY lands
    // in the managed directory under the manifest id, and scan() enforces
    // the match there. So validate without the folder-name check here.
    const { ok, errors, manifest } = readManifestFile(dirPath, null);
    if (!ok) {
      return { ok: false, error: `popcorn.json pa valid: ${errors.join('; ')}` };
    }
    const dest = path.join(extensionsDir, manifest.id);
    try {
      fs.mkdirSync(extensionsDir, { recursive: true });
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(dirPath, dest, { recursive: true });
    } catch (err) {
      return { ok: false, error: `Could not copy the extension: ${err.message}` };
    }
    scanned = null;
    return { ok: true, id: manifest.id, name: manifest.name, version: manifest.version };
  }

  /**
   * Content scripts for a URL: [{ extensionId, code }]. Only enabled
   * extensions, only scripts whose matches glob the URL. Files are read
   * fresh each call so editing an extension on disk takes effect on the
   * next navigation without a restart.
   */
  function getContentScriptsForUrl(url) {
    const { extensions } = ensureScanned();
    const out = [];
    for (const ext of extensions) {
      if (!ext.enabled) continue;
      for (const cs of ext.content_scripts) {
        if (!cs.matches.some((g) => matchesGlob(url, g))) continue;
        for (const file of cs.js) {
          try {
            const code = fs.readFileSync(path.join(ext.path, file), 'utf8');
            out.push({ extensionId: ext.id, code });
          } catch (err) {
            console.warn(`[popcorn-ext] cannot read ${ext.id}/${file}: ${err.message}`);
          }
        }
      }
    }
    return out;
  }

  // --- popcorn.storage.local (per-extension JSON file, NOT encrypted) ---
  function storageFilePath(extensionId) {
    return path.join(dataDir, `${extensionId}.json`);
  }

  function storageGet(extensionId, keys) {
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(storageFilePath(extensionId), 'utf8'));
      if (!data || typeof data !== 'object') data = {};
    } catch (_) {
      data = {};
    }
    if (keys == null) return data;
    if (typeof keys === 'string') return { [keys]: data[keys] };
    if (Array.isArray(keys)) {
      const out = {};
      for (const k of keys) out[k] = data[k];
      return out;
    }
    return data;
  }

  function storageSet(extensionId, items) {
    if (!items || typeof items !== 'object' || Array.isArray(items)) {
      throw new Error('storage.set needs an object of key/value pairs');
    }
    const current = storageGet(extensionId, null);
    const next = { ...current, ...items };
    fs.mkdirSync(dataDir, { recursive: true });
    const file = storageFilePath(extensionId);
    fs.writeFileSync(`${file}.tmp-${process.pid}`, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(`${file}.tmp-${process.pid}`, file);
    return { ok: true };
  }

  function storageRemove(extensionId, keys) {
    const current = storageGet(extensionId, null);
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) delete current[k];
    fs.mkdirSync(dataDir, { recursive: true });
    const file = storageFilePath(extensionId);
    fs.writeFileSync(`${file}.tmp-${process.pid}`, JSON.stringify(current, null, 2), 'utf8');
    fs.renameSync(`${file}.tmp-${process.pid}`, file);
    return { ok: true };
  }

  return {
    extensionsDir,
    dataDir,
    loadDisabled,
    scan,
    list,
    enable,
    disable,
    remove,
    loadUnpacked,
    loadUnpackedFromPath,
    getContentScriptsForUrl,
    storageGet,
    storageSet,
    storageRemove,
    isDisabled,
  };
}

module.exports = {
  createPopcornExtensions,
  validatePopcornManifest,
  readManifestFile,
  matchesGlob,
  STORE_KEY,
};
