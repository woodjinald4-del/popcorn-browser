'use strict';

/**
 * PopCorn Profiles (v0.3.0) — pure helpers, no Electron dependency, so they
 * can be unit-tested with plain Node.
 *
 * A profile is { id, name, color } and owns:
 *  - a Chromium session partition: `persist:main` for the built-in
 *    'default' profile (unchanged from v0.2.1, so existing cookies,
 *    storage and logins survive the upgrade), `persist:profile-<id>`
 *    for every other profile;
 *  - a password vault file: `passwords.json` for 'default',
 *    `passwords-<id>.json` for the others (see src/passwords/vault.js).
 *
 * Sessions are PERMANENT: a `persist:` partition is written to disk under
 * the app's userData directory and survives closing the app, restarting
 * it, and updating it. A signed-in account is never lost because the
 * browser closed — the partition is only cleared if the user deletes the
 * profile (which explicitly removes its partition data too).
 *
 * Profiles live in settings (`profiles` + `activeProfileId`); this module
 * only validates/normalises them and maps ids to partitions/vault files.
 */

const DEFAULT_PROFILE = { id: 'default', name: 'Default', color: '#F59E0B' };

// Profile ids become part of a Chromium partition name and a file name, so
// only lowercase letters, digits and dashes are allowed.
const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Normalise a raw id: lowercase, spaces/dots -> dash, strip the rest. */
function sanitizeId(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[\s_.]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned;
}

/** True when the id is safe to use in a partition name / file name. */
function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

/**
 * Normalise a stored profiles list: always an array, always contains a
 * valid 'default' profile first, ids unique and valid, names non-empty.
 * Unknown/invalid entries are dropped (never crash on a corrupt file).
 */
function normalizeProfiles(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const id = sanitizeId(entry.id);
    if (!isValidId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: typeof entry.name === 'string' && entry.name.trim()
        ? entry.name.trim().slice(0, 40)
        : id,
      color: typeof entry.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(entry.color)
        ? entry.color
        : '#F59E0B',
    });
  }
  if (!seen.has('default')) {
    out.unshift({ ...DEFAULT_PROFILE });
  } else if (out[0].id !== 'default') {
    // Keep 'default' first for a stable order.
    const idx = out.findIndex((p) => p.id === 'default');
    const [def] = out.splice(idx, 1);
    out.unshift(def);
  }
  return out;
}

/** Session partition for a profile id ('default' keeps 'persist:main'). */
function partitionFor(profileId) {
  const id = sanitizeId(profileId);
  if (!id || id === 'default') return 'persist:main';
  return `persist:profile-${id}`;
}

/** Vault file name for a profile id ('default' keeps 'passwords.json'). */
function vaultFileFor(profileId) {
  const id = sanitizeId(profileId);
  if (!id || id === 'default') return 'passwords.json';
  return `passwords-${id}.json`;
}

/** Generate a fresh, unique profile id from a display name. */
function newProfileId(name, existingIds) {
  const taken = new Set(existingIds || []);
  let base = sanitizeId(name) || 'profile';
  if (base === 'default') base = 'profile';
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

module.exports = {
  DEFAULT_PROFILE,
  sanitizeId,
  isValidId,
  normalizeProfiles,
  partitionFor,
  vaultFileFor,
  newProfileId,
};
