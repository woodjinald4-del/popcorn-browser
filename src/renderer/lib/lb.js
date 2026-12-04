// Shared renderer helpers: settings defaults, URL/search resolution and
// defensive access to the main-process bridge (window.lb). Every helper
// tolerates window.lb being absent (plain-browser dev) so the UI still renders.

export const DEFAULT_SETTINGS = {
  homePage: 'https://duckduckgo.com',
  searchEngine: 'duckduckgo', // duckduckgo | google | bing | brave | yahoo | ecosia | qwant | custom:<id>
  customSearchEngines: [], // [{ id, name, url }] — url contains %s for the query
  darkMode: true,
  downloadDir: '',
  defaultQuality: 'best', // best | 1080p | 720p | 480p | 360p | 144p
  defaultFormat: 'mp4', // mp4 | mp3 | webm
  maxConcurrentDownloads: 2, // 2–3 simultaneous downloads
  adblockEnabled: true,
  readerFontSize: 18,
  readerTheme: 'dark', // light | dark | sepia
  suspendInactiveTabsMinutes: 5,
  profiles: [{ id: 'default', name: 'Default', color: '#F59E0B' }],
  activeProfileId: 'default',
  // First-run default-browser prompt (see src/main/store.js): false until
  // the user answers; choice is 'set' | 'not-now' | 'dismissed' ('' = never).
  defaultBrowserPromptAnswered: false,
  defaultBrowserPromptChoice: '',
};

export const SEARCH_ENGINES = {
  duckduckgo: { label: 'DuckDuckGo', searchUrl: (q) => `https://duckduckgo.com/?q=${q}` },
  google: { label: 'Google', searchUrl: (q) => `https://www.google.com/search?q=${q}` },
  bing: { label: 'Bing', searchUrl: (q) => `https://www.bing.com/search?q=${q}` },
  brave: { label: 'Brave', searchUrl: (q) => `https://search.brave.com/search?q=${q}` },
  yahoo: { label: 'Yahoo', searchUrl: (q) => `https://search.yahoo.com/search?p=${q}` },
  ecosia: { label: 'Ecosia', searchUrl: (q) => `https://www.ecosia.org/search?q=${q}` },
  qwant: { label: 'Qwant', searchUrl: (q) => `https://www.qwant.com/?q=${q}` },
};

/**
 * Resolve the configured search engine to a search-URL builder.
 * `settings` is the full settings object (or a bare engine id string for
 * backwards compatibility). Custom engines are selected as
 * `custom:<id>` and carry a URL template containing %s.
 */
export function resolveSearchEngine(settings) {
  const engineId =
    typeof settings === 'string' ? settings : (settings && settings.searchEngine) || 'duckduckgo';
  if (typeof engineId === 'string' && engineId.startsWith('custom:')) {
    const id = engineId.slice('custom:'.length);
    const customs = (settings && Array.isArray(settings.customSearchEngines))
      ? settings.customSearchEngines
      : [];
    const found = customs.find((e) => e && e.id === id);
    if (found && typeof found.url === 'string' && found.url.includes('%s')) {
      return {
        label: found.name || found.id,
        searchUrl: (q) => found.url.replace('%s', q),
        custom: true,
      };
    }
  }
  return SEARCH_ENGINES[engineId] || SEARCH_ENGINES.duckduckgo;
}

/** All selectable engines: the 7 built-ins plus the user's custom ones. */
export function listSearchEngines(settings) {
  const customs = (settings && Array.isArray(settings.customSearchEngines))
    ? settings.customSearchEngines
    : [];
  const list = Object.entries(SEARCH_ENGINES).map(([id, e]) => ({ id, label: e.label }));
  for (const c of customs) {
    if (c && c.id && c.name) list.push({ id: `custom:${c.id}`, label: `${c.name} (custom)` });
  }
  return list;
}

export function getLb() {
  return typeof window !== 'undefined' ? window.lb || null : null;
}

/** Resolve address-bar input to a navigation URL, or null for empty input.
 * `engineOrSettings` is the settings object (preferred) or a bare engine id. */
export function resolveInput(rawInput, engineOrSettings) {
  const value = (rawInput || '').trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  // Bare hostnames / hosts with a path, e.g. example.com or example.com/x
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(value) && !value.includes(' ')) {
    return `https://${value}`;
  }
  if (/^localhost(:\d+)?(\/\S*)?$/i.test(value)) return `http://${value}`;
  const engine = resolveSearchEngine(engineOrSettings);
  return engine.searchUrl(encodeURIComponent(value));
}

/** Session partition for a PopCorn Profile id (mirrors src/main/profiles.js). */
export function partitionForProfile(profileId) {
  if (!profileId || profileId === 'default') return 'persist:main';
  return `persist:profile-${profileId}`;
}

export function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (e) {
    return '';
  }
}

export function isHttpUrl(url) {
  return /^https?:\/\//i.test(url || '');
}

/** Map a settings defaultQuality value to a yt-dlp format id understood by
 *  the downloader (see ARCHITECTURE.md). 'best' passes through as-is. */
export function qualityToFormatId(quality) {
  if (!quality || quality === 'best') return 'best';
  return quality; // '1080p' | '720p' | '480p' | '360p' | '144p'
}

export function extensionOf(filename) {
  const m = /\.([a-z0-9]+)$/i.exec(filename || '');
  return m ? m[1].toLowerCase() : '';
}

let uidCounter = 0;
export function newId(prefix) {
  uidCounter += 1;
  return `${prefix || 'id'}-${Date.now().toString(36)}-${uidCounter}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}
