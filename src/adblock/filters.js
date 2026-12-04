'use strict';

/**
 * Filter-list configuration and engine factory for PopCorn Browser's adblocker.
 *
 * The blocking engine is @ghostery/adblocker-electron (the maintained
 * successor of @cliqz/adblocker-electron — same Ghostery codebase, new npm
 * scope; see DEPS.md). Its prebuilt "ads and tracking" asset already bundles
 * EasyList + EasyPrivacy + uBlock Origin style filters, so the base engine
 * needs no list downloads. The lists below are OPTIONAL extras, applied on
 * top of the prebuilt engine with `updateFromDiff` when the caller opts in
 * (see `createEngine`). A failed extra list never breaks blocking: it is
 * logged and skipped.
 */

const fs = require('fs');
const path = require('path');

const { ElectronBlocker } = require('@ghostery/adblocker-electron');

/**
 * Optional extra filter lists, merged on top of the prebuilt ads+tracking
 * engine. All URLs were verified to return HTTP 200 on 2026-11-20.
 * These are uBlock Origin's own lists (filters, privacy, unbreak); they
 * overlap heavily with the prebuilt asset, so they are opt-in rather than
 * default — they mostly add uBO-specific fixes, not new coverage.
 */
const EXTRA_LISTS = Object.freeze([
  {
    name: 'uBlock Origin filters',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
  },
  {
    name: 'uBlock Origin privacy',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/privacy.txt',
  },
  {
    name: 'uBlock Origin unbreak',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/unbreak.txt',
  },
]);

/**
 * The prebuilt engine covers EasyList (ads) + EasyPrivacy (tracking) +
 * uBlock-style filters. This is the complete list of what the base engine
 * blocks; see MODULE.md for the honest limits (no list blocks everything,
 * YouTube ads are a moving target).
 */
const PREBUILT_LISTS_DESCRIPTION =
  'EasyList + EasyPrivacy + uBlock-style filters (Ghostery prebuilt ads+tracking asset)';

/**
 * Hostname helpers shared by the adblock module.
 */

/** Extract the hostname from a URL string; returns '' when unparsable. */
function hostFromUrl(url) {
  if (!url || typeof url !== 'string') {
    return '';
  }
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (_err) {
    return '';
  }
}

/**
 * True when `host` equals `entry` or is a subdomain of it
 * (e.g. `www.youtube.com` matches entry `youtube.com`).
 */
function hostMatches(host, entry) {
  if (!host || !entry) {
    return false;
  }
  const h = String(host).toLowerCase();
  const e = String(entry).toLowerCase().replace(/^www\./, '');
  return h === e || h.endsWith('.' + e);
}

/**
 * Tracker heuristic used for the shield badge's `trackers` counter.
 * The engine's prebuilt asset merges EasyList and EasyPrivacy, so a blocked
 * request cannot be traced back to the list it came from. We therefore count
 * a blocked request as a "tracker" when the engine itself classifies it as
 * third-party (`request.isThirdParty`, computed from the page and request
 * hostnames by the engine). First-party blocked requests count as ads.
 * This is a heuristic, not a per-list attribution — see MODULE.md.
 */
function isTrackerRequest(request) {
  return Boolean(request && request.isThirdParty);
}

/**
 * Create a blocking engine.
 *
 * @param {object} [options]
 * @param {function} [options.fetchImpl] Fetch implementation. Defaults to
 *   the global `fetch` (present in Electron's Node 22 runtime). The prebuilt
 *   asset is downloaded on a cold start only; afterwards the disk cache is
 *   used and no network is needed.
 * @param {string} [options.cachePath] File path for the serialized engine
 *   cache. When omitted, no disk cache is used and the prebuilt asset is
 *   fetched on every launch.
 * @param {Array<{name:string,url:string}>} [options.extraLists] Extra filter
 *   lists to merge on top of the prebuilt engine (defaults to []). Pass
 *   `EXTRA_LISTS` to add the uBlock Origin lists.
 * @returns {Promise<{blocker: ElectronBlocker, extraListsApplied: string[],
 *   extraListErrors: Array<{name:string,url:string,error:string}>}>}
 */
async function createEngine(options) {
  const opts = options || {};
  const fetchImpl =
    opts.fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  if (typeof fetchImpl !== 'function') {
    throw new Error(
      'Adblock: no fetch implementation available. Pass options.fetchImpl to createEngine().',
    );
  }

  let blocker;
  if (opts.cachePath) {
    const cachePath = path.resolve(opts.cachePath);
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetchImpl, {
      path: cachePath,
      read: fs.promises.readFile,
      write: fs.promises.writeFile,
    });
  } else {
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetchImpl);
  }

  const extraListsApplied = [];
  const extraListErrors = [];
  for (const list of opts.extraLists || []) {
    try {
      const response = await fetchImpl(list.url);
      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }
      const text = await response.text();
      if (!text || !text.trim()) {
        throw new Error('empty list');
      }
      blocker.updateFromDiff({ added: text });
      extraListsApplied.push(list.name || list.url);
    } catch (err) {
      extraListErrors.push({
        name: list.name || list.url,
        url: list.url,
        error: err && err.message ? err.message : String(err),
      });
    }
  }

  return { blocker, extraListsApplied, extraListErrors };
}

module.exports = {
  EXTRA_LISTS,
  PREBUILT_LISTS_DESCRIPTION,
  hostFromUrl,
  hostMatches,
  isTrackerRequest,
  createEngine,
};
