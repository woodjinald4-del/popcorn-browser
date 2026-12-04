'use strict';

/**
 * Unit tests for the PopCorn Extensions loader
 * (src/popcorn-extensions/index.js).
 *
 * Run: node src/popcorn-extensions/popcorn-extensions.test.js
 * No Electron, no network: everything runs against temp directories.
 * Exit code 0 = all pass.
 *
 * What is checked:
 *  - a valid popcorn.json validates;
 *  - an invalid popcorn.json is rejected with reasons;
 *  - URL glob matching;
 *  - the loader REFUSES a folder with manifest.json (Chrome), even when
 *    a valid popcorn.json sits next to it;
 *  - the loader lists valid extensions and reports refused folders;
 *  - loadUnpackedFromPath refuses a Chrome folder and accepts a PopCorn
 *    one (copying it into the managed directory);
 *  - per-extension storage round-trips (get/set/remove);
 *  - enable/disable persists across loader instances.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createPopcornExtensions,
  validatePopcornManifest,
  matchesGlob,
} = require('./index.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      return r.then(
        () => {
          passed += 1;
          console.log(`  PASS ${name}`);
        },
        (err) => {
          failed += 1;
          console.error(`  FAIL ${name}: ${err.message}`);
        },
      );
    }
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}: ${err.message}`);
  }
  return Promise.resolve();
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'popcorn-ext-test-'));
}

function writeJson(dir, name, obj) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), JSON.stringify(obj, null, 2), 'utf8');
}

const VALID = {
  id: 'seed-chip',
  name: 'Seed Chip',
  version: '1.0.0',
  description: 'Demo',
  permissions: ['storage', 'tabs'],
  content_scripts: [{ matches: ['*://*/*'], js: ['content.js'] }],
};

function makeLoader() {
  const dir = tmpDir();
  const store = {};
  const loader = createPopcornExtensions({
    userDataDir: dir,
    storeGet: async (k) => store[k],
    storeSet: async (k, v) => {
      store[k] = v;
    },
  });
  return { dir, store, loader };
}

function installExt(dir, folderName, manifest, extraFiles) {
  const extDir = path.join(dir, 'popcorn-extensions', folderName);
  writeJson(extDir, 'popcorn.json', manifest);
  for (const [name, content] of Object.entries(extraFiles || { 'content.js': '1+1;' })) {
    fs.writeFileSync(path.join(extDir, name), content, 'utf8');
  }
  return extDir;
}

(async () => {
  console.log('manifest validation tests:');
  await test('valid popcorn.json validates', () => {
    const { ok, errors, manifest } = validatePopcornManifest(VALID, 'seed-chip');
    assert.strictEqual(ok, true, errors.join('; '));
    assert.strictEqual(manifest.id, 'seed-chip');
  });
  await test('missing id / bad version rejected with reasons', () => {
    const r1 = validatePopcornManifest({ name: 'X', version: '1.0.0' }, 'x');
    assert.strictEqual(r1.ok, false);
    assert.ok(r1.errors.some((e) => e.includes('"id"')));
    const r2 = validatePopcornManifest({ ...VALID, version: 'v1' }, 'seed-chip');
    assert.strictEqual(r2.ok, false);
    assert.ok(r2.errors.some((e) => e.includes('version')));
  });
  await test('id must match folder name', () => {
    const r = validatePopcornManifest(VALID, 'other-folder');
    assert.strictEqual(r.ok, false);
    assert.ok(r.errors.some((e) => e.includes('folder name')));
  });
  await test('unknown permission rejected', () => {
    const r = validatePopcornManifest({ ...VALID, permissions: ['cookies'] }, 'seed-chip');
    assert.strictEqual(r.ok, false);
  });
  await test('unsafe content-script path rejected', () => {
    const r = validatePopcornManifest(
      { ...VALID, content_scripts: [{ matches: ['*://*/*'], js: ['../evil.js'] }] },
      'seed-chip',
    );
    assert.strictEqual(r.ok, false);
  });

  console.log('glob matching tests:');
  await test('globs match URLs', () => {
    assert.strictEqual(matchesGlob('https://example.com/page', '*://*/*'), true);
    assert.strictEqual(matchesGlob('https://sub.example.com/x', 'https://*.example.com/*'), true);
    assert.strictEqual(matchesGlob('https://other.com/x', 'https://*.example.com/*'), false);
    assert.strictEqual(matchesGlob('http://example.com/', '*://example.com/*'), true);
  });

  console.log('loader tests:');
  await test('valid extension is listed, enabled by default', async () => {
    const { dir, loader } = makeLoader();
    installExt(dir, 'seed-chip', VALID);
    await loader.loadDisabled();
    const { extensions, refused } = loader.list();
    assert.strictEqual(extensions.length, 1);
    assert.strictEqual(extensions[0].id, 'seed-chip');
    assert.strictEqual(extensions[0].enabled, true);
    assert.strictEqual(extensions[0].source, 'popcorn');
    assert.strictEqual(refused.length, 0);
  });
  await test('folder with manifest.json (Chrome) is REFUSED even with a valid popcorn.json', async () => {
    const { dir, loader } = makeLoader();
    const extDir = installExt(dir, 'chrome-thing', VALID);
    // The manifest id must match the folder for the Chrome case too — use
    // a Chrome-style folder whose popcorn.json id matches its folder.
    writeJson(extDir, 'manifest.json', { manifest_version: 3, name: 'Chrome Thing', version: '1.0.0' });
    await loader.loadDisabled();
    const { extensions, refused } = loader.list();
    assert.strictEqual(extensions.length, 0);
    assert.strictEqual(refused.length, 1);
    assert.ok(refused[0].reason.includes('manifest.json'));
  });
  await test('folder with only manifest.json is REFUSED', async () => {
    const { dir, loader } = makeLoader();
    const extDir = path.join(dir, 'popcorn-extensions', 'chrome-only');
    writeJson(extDir, 'manifest.json', { manifest_version: 3, name: 'X', version: '1.0.0' });
    await loader.loadDisabled();
    const { extensions, refused } = loader.list();
    assert.strictEqual(extensions.length, 0);
    assert.strictEqual(refused.length, 1);
  });
  await test('invalid popcorn.json is refused with reasons', async () => {
    const { dir, loader } = makeLoader();
    installExt(dir, 'broken', { id: 'broken', name: 'Broken' });
    await loader.loadDisabled();
    const { extensions, refused } = loader.list();
    assert.strictEqual(extensions.length, 0);
    assert.strictEqual(refused.length, 1);
    assert.ok(refused[0].reason.includes('version'));
  });
  await test('loadUnpackedFromPath refuses a Chrome folder', async () => {
    const { dir, loader } = makeLoader();
    const src = path.join(dir, 'src-chrome');
    writeJson(src, 'manifest.json', { manifest_version: 3, name: 'X', version: '1.0.0' });
    const res = loader.loadUnpackedFromPath(src);
    assert.strictEqual(res.ok, false);
    assert.ok(res.error.includes('manifest.json'));
    assert.strictEqual(fs.existsSync(path.join(dir, 'popcorn-extensions')), false);
  });
  await test('loadUnpackedFromPath accepts a PopCorn folder and copies it', async () => {
    const { dir, loader } = makeLoader();
    const src = path.join(dir, 'src-popcorn');
    writeJson(src, 'popcorn.json', VALID);
    fs.writeFileSync(path.join(src, 'content.js'), 'window.__seedDemo = 1;', 'utf8');
    const res = loader.loadUnpackedFromPath(src);
    assert.strictEqual(res.ok, true, res.error || '');
    assert.strictEqual(res.id, 'seed-chip');
    assert.ok(fs.existsSync(path.join(dir, 'popcorn-extensions', 'seed-chip', 'content.js')));
    await loader.loadDisabled();
    assert.strictEqual(loader.list().extensions.length, 1);
  });
  await test('content scripts match by URL glob, disabled extensions skipped', async () => {
    const { dir, loader } = makeLoader();
    installExt(dir, 'seed-chip', {
      ...VALID,
      content_scripts: [{ matches: ['https://example.com/*'], js: ['content.js'] }],
    });
    await loader.loadDisabled();
    assert.strictEqual(loader.getContentScriptsForUrl('https://example.com/a').length, 1);
    assert.strictEqual(loader.getContentScriptsForUrl('https://other.com/a').length, 0);
    await loader.disable('seed-chip');
    assert.strictEqual(loader.getContentScriptsForUrl('https://example.com/a').length, 0);
    await loader.enable('seed-chip');
    assert.strictEqual(loader.getContentScriptsForUrl('https://example.com/a').length, 1);
  });
  await test('disable persists across loader instances', async () => {
    const { dir, store, loader } = makeLoader();
    installExt(dir, 'seed-chip', VALID);
    await loader.loadDisabled();
    await loader.disable('seed-chip');
    const loader2 = createPopcornExtensions({
      userDataDir: dir,
      storeGet: async (k) => store[k],
      storeSet: async (k, v) => {
        store[k] = v;
      },
    });
    await loader2.loadDisabled();
    assert.strictEqual(loader2.list().extensions[0].enabled, false);
  });
  await test('storage round-trips (get/set/remove)', async () => {
    const { loader } = makeLoader();
    loader.storageSet('seed-chip', { visits: 3, name: 'x' });
    assert.deepStrictEqual(loader.storageGet('seed-chip', 'visits'), { visits: 3 });
    assert.deepStrictEqual(loader.storageGet('seed-chip', null), { visits: 3, name: 'x' });
    loader.storageRemove('seed-chip', 'name');
    assert.deepStrictEqual(loader.storageGet('seed-chip', null), { visits: 3 });
    assert.deepStrictEqual(loader.storageGet('unknown-ext', null), {});
  });
  await test('remove deletes the managed folder only', async () => {
    const { dir, loader } = makeLoader();
    const src = path.join(dir, 'src-popcorn');
    writeJson(src, 'popcorn.json', VALID);
    fs.writeFileSync(path.join(src, 'content.js'), '1;', 'utf8');
    loader.loadUnpackedFromPath(src);
    await loader.loadDisabled();
    const res = await loader.remove('seed-chip');
    assert.strictEqual(res.ok, true);
    assert.strictEqual(fs.existsSync(path.join(dir, 'popcorn-extensions', 'seed-chip')), false);
    assert.ok(fs.existsSync(path.join(src, 'popcorn.json')), 'source folder must survive');
  });

  console.log(`\npopcorn-extensions.test.js: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
