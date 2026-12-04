'use strict';

/**
 * PopCorn Browser data store (main process only).
 *
 * Plain JSON files under app.getPath('userData'), one file per key:
 *   bookmarks.json  — [{ id, url, title, createdAt }]
 *   history.json    — [{ id, url, title, visitedAt }], newest first, capped at 1000
 *   settings.json   — settings object (see DEFAULT_SETTINGS)
 *   downloads.json  — download job records (owned in content by the downloader
 *                       module, persisted through this store)
 *
 * The renderer NEVER touches the filesystem directly; it reaches this store
 * only through the IPC channels wired in src/main/ipc.js and exposed as
 * window.lb.store / window.lb.settings in the preload.
 *
 * Writes are atomic: write to a temp file in the same directory, then rename
 * over the target, so a crash mid-write cannot leave a half-written JSON file.
 */

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const HISTORY_MAX_ENTRIES = 1000;

// Settings schema defaults — see ARCHITECTURE.md. `adblockWhitelist` is part
// of the schema too: the adblock module stores per-host whitelisting there.
const DEFAULT_SETTINGS = {
  homePage: 'https://duckduckgo.com',
  searchEngine: 'duckduckgo', // duckduckgo | google | bing | brave | yahoo | ecosia | qwant | custom:<id>
  // User-defined search engines: [{ id, name, url }] where url contains %s
  // for the query. See src/renderer/lib/lb.js resolveSearchUrl().
  customSearchEngines: [],
  darkMode: true,
  downloadDir: '', // '' = OS default Downloads folder
  defaultQuality: 'best', // best | 1080p | 720p | 480p | 360p | 144p
  defaultFormat: 'mp4', // mp4 | mp3 | webm
  maxConcurrentDownloads: 2, // 2–3 simultaneous downloads
  adblockEnabled: true,
  adblockWhitelist: [], // array of hostnames with blocking disabled
  readerFontSize: 18,
  readerTheme: 'dark', // light | dark | sepia
  suspendInactiveTabsMinutes: 5,
  // PopCorn Profiles (v0.3.0): each profile has its own session partition
  // (persist:profile-<id>), cookie jar, storage and password vault, so
  // several accounts stay signed in at the same time without mixing.
  // The 'default' profile keeps the historic partition 'persist:main'.
  profiles: [{ id: 'default', name: 'Default', color: '#F59E0B' }],
  activeProfileId: 'default',
  // First-run default-browser prompt: set to true once the user has
  // answered (either way) so the banner never nags again. Choice is
  // 'set' | 'not-now' | 'dismissed' ('' = never answered).
  defaultBrowserPromptAnswered: false,
  defaultBrowserPromptChoice: '',
};

// Default (empty) value for each store key when no file exists yet.
const KEY_DEFAULTS = {
  bookmarks: [],
  history: [],
  settings: DEFAULT_SETTINGS,
  downloads: [],
};

let userDataDir = null;

/**
 * Resolve and create the userData directory. Must be called after the app
 * is ready (app.getPath('userData') is only reliable then). Safe to call
 * more than once.
 */
function init() {
  if (userDataDir) return userDataDir;
  userDataDir = app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });
  return userDataDir;
}

function filePathFor(key) {
  if (!userDataDir) init();
  return path.join(userDataDir, `${key}.json`);
}

function readFileOrNull(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    // A corrupt file must not take the whole browser down: log and treat as
    // missing so the caller falls back to defaults.
    console.error(`[store] failed to read ${filePath}:`, err.message);
    return null;
  }
}

/**
 * Get the value stored under `key`.
 * Returns the parsed JSON value, or the key's default (empty array / default
 * settings) when no file exists yet. Unknown keys return null.
 */
function get(key) {
  const raw = readFileOrNull(filePathFor(key));
  if (raw === null) {
    const fallback = KEY_DEFAULTS[key];
    return fallback === undefined ? null : structuredClone(fallback);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[store] corrupt JSON in ${key}.json, using default:`, err.message);
    const fallback = KEY_DEFAULTS[key];
    return fallback === undefined ? null : structuredClone(fallback);
  }
}

/**
 * Set the value stored under `key` (atomic write: temp file + rename).
 * History is capped at HISTORY_MAX_ENTRIES entries (newest first) here, so
 * the cap holds no matter which caller writes the key.
 * Returns { ok: true }.
 */
function set(key, value) {
  let toWrite = value;
  if (key === 'history' && Array.isArray(value)) {
    toWrite = value.slice(0, HISTORY_MAX_ENTRIES);
  }
  const filePath = filePathFor(key);
  const tmpPath = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(toWrite, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
  return { ok: true };
}

/**
 * Get the settings object: stored settings merged over the defaults, so
 * settings added in a later version appear with their default value even
 * for existing installs.
 */
function getSettings() {
  const stored = get('settings');
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  return { ...structuredClone(DEFAULT_SETTINGS), ...stored };
}

/**
 * Merge `patch` into the stored settings and persist the result.
 * Returns the full merged settings object.
 */
function setSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('settings patch must be a plain object');
  }
  const merged = { ...getSettings(), ...patch };
  set('settings', merged);
  return merged;
}

module.exports = {
  init,
  get,
  set,
  getSettings,
  setSettings,
  getDefaultSettings: () => structuredClone(DEFAULT_SETTINGS),
  HISTORY_MAX_ENTRIES,
};
