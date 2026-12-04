'use strict';

/**
 * PopCorn Browser — password vault (encrypted credential storage).
 *
 * Design:
 *  - The vault file lives under app.getPath('userData') as `passwords.json`:
 *      { version: 1, backend: 'safestorage' | 'local-key', payload: '<base64>' }
 *    `payload` is the encrypted JSON of the entries array:
 *      [{ id, origin, username, password, title, createdAt, updatedAt }]
 *  - Backend 1 (preferred): Electron `safeStorage` — the OS keychain
 *    (GNOME Keyring / KWallet / macOS Keychain / Windows DPAPI). The key
 *    never touches disk in this mode.
 *  - Backend 2 (fallback): when no OS keychain is available (e.g. a minimal
 *    Linux install with no secret service running — `safeStorage.
 *    isEncryptionAvailable()` returns false), AES-256-GCM with a key derived
 *    (scrypt) from a random 32-byte secret stored in `vault-key.bin`
 *    (mode 0600) next to the vault. This still encrypts the vault at rest,
 *    but the key lives on disk, so it is weaker than the keychain backend.
 *    The backend used is recorded in the file and reported by status(), so
 *    the user always knows which one protects their passwords.
 *  - The backend is chosen at SAVE time and recorded in the file; LOAD
 *    understands both, so a vault migrates automatically when a keychain
 *    becomes available later (next save re-encrypts with safeStorage).
 *  - Plaintext passwords are NEVER written to any file or log: only the
 *    encrypted payload is persisted, and this module logs counts only.
 *
 * This file is pure logic: it takes its dependencies (userDataDir,
 * safeStorage) as parameters and never requires 'electron', so the crypto
 * round-trip can be unit-tested with plain Node (see vault.test.js).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VAULT_FILE = 'passwords.json';
const KEY_FILE = 'vault-key.bin';
const VAULT_VERSION = 1;

// scrypt parameters for the local-key fallback (OWASP-recommended ballpark
// for interactive use; the vault is small so this stays fast).
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };
const KEY_LEN = 32;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;

/** Read the local-key secret (creating it once, mode 0600, if absent). */
function getOrCreateLocalKey(userDataDir) {
  const keyPath = path.join(userDataDir, KEY_FILE);
  try {
    const existing = fs.readFileSync(keyPath);
    if (existing && existing.length >= KEY_LEN) return existing;
  } catch (_) {
    // missing — create below
  }
  const secret = crypto.randomBytes(KEY_LEN);
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(keyPath, secret, { mode: 0o600 });
  try {
    fs.chmodSync(keyPath, 0o600);
  } catch (_) {
    // best-effort on filesystems without unix modes
  }
  return secret;
}

/** AES-256-GCM encrypt a UTF-8 string. Returns Buffer: salt|iv|tag|ciphertext. */
function encryptLocal(plainText, userDataDir) {
  const secret = getOrCreateLocalKey(userDataDir);
  const salt = crypto.randomBytes(SALT_LEN);
  const key = crypto.scryptSync(secret, salt, KEY_LEN, SCRYPT_OPTS);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([salt, iv, tag, ciphertext]);
}

/** AES-256-GCM decrypt a Buffer produced by encryptLocal. */
function decryptLocal(blob, userDataDir) {
  if (!Buffer.isBuffer(blob) || blob.length < SALT_LEN + IV_LEN + TAG_LEN + 1) {
    throw new Error('vault payload is too short to be a valid local-key blob');
  }
  const secret = getOrCreateLocalKey(userDataDir);
  const salt = blob.subarray(0, SALT_LEN);
  const iv = blob.subarray(SALT_LEN, SALT_LEN + IV_LEN);
  const tag = blob.subarray(SALT_LEN + IV_LEN, SALT_LEN + IV_LEN + TAG_LEN);
  const ciphertext = blob.subarray(SALT_LEN + IV_LEN + TAG_LEN);
  const key = crypto.scryptSync(secret, salt, KEY_LEN, SCRYPT_OPTS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** Atomic write: temp file in the same directory, then rename. */
function writeFileAtomic(filePath, content) {
  const tmpPath = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function createVault({ userDataDir, safeStorage, fileName }) {
  if (!userDataDir || typeof userDataDir !== 'string') {
    throw new Error('vault: userDataDir is required');
  }
  // Per-profile vault file (v0.3.0 PopCorn Profiles): the 'default' profile
  // keeps 'passwords.json'; other profiles use 'passwords-<id>.json' so
  // each profile's credentials stay separate. See src/main/profiles.js.
  const vaultFileName =
    typeof fileName === 'string' && fileName ? fileName : VAULT_FILE;
  const vaultPath = () => path.join(userDataDir, vaultFileName);

  function backendAvailable() {
    try {
      return !!(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function'
        && safeStorage.isEncryptionAvailable());
    } catch (_) {
      return false;
    }
  }

  function encrypt(plainText) {
    if (backendAvailable()) {
      const buf = safeStorage.encryptString(plainText);
      if (!buf || buf.length === 0) throw new Error('safeStorage returned an empty ciphertext');
      return { backend: 'safestorage', payload: Buffer.from(buf).toString('base64') };
    }
    return { backend: 'local-key', payload: encryptLocal(plainText, userDataDir).toString('base64') };
  }

  function decrypt(record) {
    if (!record || typeof record.payload !== 'string') {
      throw new Error('vault record has no payload');
    }
    const blob = Buffer.from(record.payload, 'base64');
    if (record.backend === 'safestorage') {
      if (!safeStorage || typeof safeStorage.decryptString !== 'function') {
        throw new Error('vault was encrypted with the OS keychain, which is not available now');
      }
      return safeStorage.decryptString(blob);
    }
    if (record.backend === 'local-key') {
      return decryptLocal(blob, userDataDir);
    }
    throw new Error(`vault backend '${record.backend}' is unknown`);
  }

  /** Load and decrypt the entries array. Returns [] when no vault exists. */
  function loadEntries() {
    let raw = null;
    try {
      raw = fs.readFileSync(vaultPath(), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    let record;
    try {
      record = JSON.parse(raw);
    } catch (_) {
      // Corrupt file: quarantine it (never delete user data silently) and
      // start from an empty vault so the browser keeps working.
      const quarantine = `${vaultPath()}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(vaultPath(), quarantine);
        console.warn(`[vault] corrupt vault file moved to ${quarantine}; starting with an empty vault.`);
      } catch (_) {
        // if the rename fails, fall through to an empty vault anyway
      }
      return [];
    }
    if (!record || record.version !== VAULT_VERSION || typeof record.payload !== 'string') {
      return [];
    }
    const plain = decrypt(record);
    const entries = JSON.parse(plain);
    if (!Array.isArray(entries)) return [];
    return entries;
  }

  /** Encrypt and persist the entries array. Returns the backend used. */
  function saveEntries(entries) {
    if (!Array.isArray(entries)) throw new Error('vault entries must be an array');
    fs.mkdirSync(userDataDir, { recursive: true });
    const { backend, payload } = encrypt(JSON.stringify(entries));
    writeFileAtomic(vaultPath(), JSON.stringify({ version: VAULT_VERSION, backend, payload }, null, 2));
    return backend;
  }

  /** Non-sensitive status: which backend protects the vault + entry count. */
  function status() {
    let count = 0;
    let storedBackend = null;
    try {
      const entries = loadEntries();
      count = entries.length;
      try {
        const raw = fs.readFileSync(vaultPath(), 'utf8');
        storedBackend = JSON.parse(raw).backend || null;
      } catch (_) {
        storedBackend = null;
      }
    } catch (err) {
      return { ok: false, backend: null, available: backendAvailable(), count: 0, error: err.message };
    }
    return {
      ok: true,
      // backend that WILL be used for the next save (keychain when available)
      backend: backendAvailable() ? 'safestorage' : 'local-key',
      // backend the file on disk currently uses (null = no vault yet)
      storedBackend,
      available: backendAvailable(),
      count,
    };
  }

  return { loadEntries, saveEntries, status, encrypt, decrypt, backendAvailable };
}

module.exports = { createVault, VAULT_FILE, KEY_FILE };
