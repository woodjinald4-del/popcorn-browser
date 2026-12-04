'use strict';

/**
 * Unit tests for the PopCorn password vault (src/passwords/vault.js) and
 * the PopCorn Profiles helpers (src/main/profiles.js).
 *
 * Run: node src/passwords/vault.test.js
 * No Electron, no network, no real credentials: everything runs against
 * temp directories and a fake safeStorage object. Exit code 0 = all pass.
 *
 * What is checked:
 *  - crypto round-trip on the local-key backend (AES-256-GCM + scrypt):
 *    save -> load returns the same entries;
 *  - crypto round-trip on the safeStorage backend (fake keychain);
 *  - tampering with the payload fails loudly (GCM auth tag) instead of
 *    returning garbage;
 *  - NO plaintext password ever appears in the vault file on disk;
 *  - the local-key file (vault-key.bin) is created mode 0600;
 *  - corrupt vault files are quarantined, never deleted;
 *  - profile helpers: partition / vault-file mapping, id sanitising,
 *    normalisation (a 'default' profile is always present first).
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createVault, VAULT_FILE } = require('./vault.js');
const profiles = require('../main/profiles.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}: ${err.message}`);
  }
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'popcorn-vault-test-'));
}

// Fake OS keychain: XOR "encryption" — only used to prove the vault calls
// safeStorage.encryptString/decryptString and records the backend, never
// as a real cipher (the real cipher is tested on the local-key backend).
function fakeSafeStorage() {
  const KEY = Buffer.from('fake-keychain-key-for-tests-only');
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => {
      const buf = Buffer.from(plain, 'utf8');
      const out = Buffer.alloc(buf.length);
      for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ KEY[i % KEY.length];
      return out;
    },
    decryptString: (buf) => {
      const out = Buffer.alloc(buf.length);
      for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ KEY[i % KEY.length];
      return out.toString('utf8');
    },
  };
}

const ENTRIES = [
  {
    id: 'e1',
    origin: 'https://mail.example.test',
    username: 'ada@example.test',
    password: 'S3cret-P@ssw0rd!',
    title: 'Example Mail',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'e2',
    origin: 'https://bank.example.test',
    username: 'ada',
    password: 'another-secret-123',
    title: 'Example Bank',
    createdAt: 1700000001000,
    updatedAt: 1700000001000,
  },
];

console.log('vault tests (local-key backend):');
test('round-trip save/load returns the same entries', () => {
  const dir = tmpDir();
  const vault = createVault({ userDataDir: dir, safeStorage: null });
  const backend = vault.saveEntries(ENTRIES);
  assert.strictEqual(backend, 'local-key');
  assert.deepStrictEqual(vault.loadEntries(), ENTRIES);
  assert.strictEqual(vault.status().count, 2);
  assert.strictEqual(vault.status().storedBackend, 'local-key');
});

test('no plaintext password in the vault file on disk', () => {
  const dir = tmpDir();
  const vault = createVault({ userDataDir: dir, safeStorage: null });
  vault.saveEntries(ENTRIES);
  const raw = fs.readFileSync(path.join(dir, VAULT_FILE), 'utf8');
  for (const e of ENTRIES) {
    assert.ok(!raw.includes(e.password), `vault file leaks password for ${e.origin}`);
    assert.ok(!raw.includes(e.username), `vault file leaks username for ${e.origin}`);
  }
});

test('tampered payload fails loudly (GCM auth)', () => {
  const dir = tmpDir();
  const vault = createVault({ userDataDir: dir, safeStorage: null });
  vault.saveEntries(ENTRIES);
  const file = path.join(dir, VAULT_FILE);
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  const blob = Buffer.from(record.payload, 'base64');
  blob[blob.length - 1] ^= 0xff; // flip a ciphertext byte
  record.payload = blob.toString('base64');
  fs.writeFileSync(file, JSON.stringify(record));
  assert.throws(() => vault.loadEntries(), /Unsupported state|unable to authenticate|bad decrypt/i);
});

test('local-key file is created mode 0600', () => {
  const dir = tmpDir();
  const vault = createVault({ userDataDir: dir, safeStorage: null });
  vault.saveEntries(ENTRIES);
  const mode = fs.statSync(path.join(dir, 'vault-key.bin')).mode & 0o777;
  assert.strictEqual(mode, 0o600, `vault-key.bin mode is ${mode.toString(8)}, expected 600`);
});

test('corrupt vault file is quarantined, not deleted', () => {
  const dir = tmpDir();
  const vault = createVault({ userDataDir: dir, safeStorage: null });
  vault.saveEntries(ENTRIES);
  fs.writeFileSync(path.join(dir, VAULT_FILE), '{not json');
  assert.deepStrictEqual(vault.loadEntries(), []);
  const leftovers = fs.readdirSync(dir).filter((f) => f.startsWith(`${VAULT_FILE}.corrupt-`));
  assert.strictEqual(leftovers.length, 1, 'corrupt file should be quarantined');
});

test('missing vault loads as empty', () => {
  const dir = tmpDir();
  const vault = createVault({ userDataDir: dir, safeStorage: null });
  assert.deepStrictEqual(vault.loadEntries(), []);
  assert.strictEqual(vault.status().count, 0);
  assert.strictEqual(vault.status().storedBackend, null);
});

test('per-profile vault file stays separate', () => {
  const dir = tmpDir();
  const a = createVault({ userDataDir: dir, safeStorage: null });
  const b = createVault({ userDataDir: dir, safeStorage: null, fileName: 'passwords-work.json' });
  a.saveEntries([ENTRIES[0]]);
  b.saveEntries([ENTRIES[1]]);
  assert.strictEqual(a.loadEntries().length, 1);
  assert.strictEqual(a.loadEntries()[0].id, 'e1');
  assert.strictEqual(b.loadEntries().length, 1);
  assert.strictEqual(b.loadEntries()[0].id, 'e2');
});

console.log('vault tests (safeStorage backend, fake keychain):');
test('round-trip save/load via safeStorage', () => {
  const dir = tmpDir();
  const vault = createVault({ userDataDir: dir, safeStorage: fakeSafeStorage() });
  const backend = vault.saveEntries(ENTRIES);
  assert.strictEqual(backend, 'safestorage');
  assert.deepStrictEqual(vault.loadEntries(), ENTRIES);
  assert.strictEqual(vault.status().backend, 'safestorage');
  assert.strictEqual(vault.status().storedBackend, 'safestorage');
});

test('safeStorage vault file holds no plaintext either', () => {
  const dir = tmpDir();
  const vault = createVault({ userDataDir: dir, safeStorage: fakeSafeStorage() });
  vault.saveEntries(ENTRIES);
  const raw = fs.readFileSync(path.join(dir, VAULT_FILE), 'utf8');
  // The fake keychain XORs, so the real passwords must not appear literally.
  for (const e of ENTRIES) {
    assert.ok(!raw.includes(e.password), `vault file leaks password for ${e.origin}`);
  }
});

console.log('profile helper tests:');
test('default profile keeps persist:main + passwords.json', () => {
  assert.strictEqual(profiles.partitionFor('default'), 'persist:main');
  assert.strictEqual(profiles.vaultFileFor('default'), 'passwords.json');
  assert.strictEqual(profiles.partitionFor(''), 'persist:main');
});

test('other profiles get their own partition + vault file', () => {
  assert.strictEqual(profiles.partitionFor('work'), 'persist:profile-work');
  assert.strictEqual(profiles.vaultFileFor('work'), 'passwords-work.json');
});

test('ids are sanitised', () => {
  assert.strictEqual(profiles.sanitizeId('Work Mail!'), 'work-mail');
  assert.strictEqual(profiles.sanitizeId('  Yahoo 2 '), 'yahoo-2');
  assert.strictEqual(profiles.isValidId('work-2'), true);
  assert.strictEqual(profiles.isValidId('Work'), false);
  assert.strictEqual(profiles.isValidId(''), false);
});

test('normalisation always keeps a valid default profile first', () => {
  const out = profiles.normalizeProfiles([{ id: 'work', name: 'Work' }, { id: '!!!' }, null]);
  assert.strictEqual(out[0].id, 'default');
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[1].id, 'work');
  const empty = profiles.normalizeProfiles(null);
  assert.deepStrictEqual(empty, [{ id: 'default', name: 'Default', color: '#F59E0B' }]);
});

test('newProfileId is unique', () => {
  assert.strictEqual(profiles.newProfileId('Work', ['work']), 'work-2');
  assert.strictEqual(profiles.newProfileId('Default', ['default']), 'profile');
});

console.log(`\nvault.test.js: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
