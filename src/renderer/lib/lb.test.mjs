// Unit tests for the search/address resolution in src/renderer/lib/lb.js.
// Run: node src/renderer/lib/lb.test.mjs
// No Electron, no network. Exit code 0 = all pass.
//
// What is checked:
//  - resolveInput: full URLs pass through, bare hosts get https://,
//    localhost gets http://, plain text searches with the configured engine;
//  - the 7 built-in engines resolve to their own search hosts;
//  - custom engines (custom:<id> with a %s URL) resolve, and a custom
//    engine without %s (or an unknown id) falls back to DuckDuckGo;
//  - listSearchEngines lists the 7 built-ins plus custom ones;
//  - partitionForProfile mirrors src/main/profiles.js.
import { strict as assert } from 'node:assert';
import {
  resolveInput,
  resolveSearchEngine,
  listSearchEngines,
  partitionForProfile,
} from './lb.js';

let n = 0;
function check(name, cond) {
  n += 1;
  assert.ok(cond, name);
  console.log(`  PASS ${name}`);
}

const base = { searchEngine: 'duckduckgo', customSearchEngines: [] };

// --- resolveInput: URLs and hosts ---
check('https URL passes through', resolveInput('https://example.com/x', base) === 'https://example.com/x');
check('http URL passes through', resolveInput('http://127.0.0.1:8765/a', base) === 'http://127.0.0.1:8765/a');
check('bare host gets https://', resolveInput('example.com', base) === 'https://example.com');
check('bare host with path gets https://', resolveInput('example.com/foo/bar', base) === 'https://example.com/foo/bar');
check('localhost gets http://', resolveInput('localhost:8765/index.html', base) === 'http://localhost:8765/index.html');
check('empty input returns null', resolveInput('   ', base) === null);

// --- resolveInput: search with each built-in engine ---
const engineHosts = {
  duckduckgo: 'duckduckgo.com/?q=hello%20world',
  google: 'www.google.com/search?q=hello%20world',
  bing: 'www.bing.com/search?q=hello%20world',
  brave: 'search.brave.com/search?q=hello%20world',
  yahoo: 'search.yahoo.com/search?p=hello%20world',
  ecosia: 'www.ecosia.org/search?q=hello%20world',
  qwant: 'www.qwant.com/?q=hello%20world',
};
for (const [id, host] of Object.entries(engineHosts)) {
  const url = resolveInput('hello world', { searchEngine: id, customSearchEngines: [] });
  check(`search "${id}" -> ${host}`, url === `https://${host}`);
}
// Bare engine-id form (backwards compat).
check('bare engine id string works', resolveInput('hello world', 'brave').includes('search.brave.com'));

// --- custom engines ---
const customs = {
  searchEngine: 'custom:ddg-lite',
  customSearchEngines: [{ id: 'ddg-lite', name: 'DDG Lite', url: 'https://lite.duckduckgo.com/lite/?q=%s' }],
};
check(
  'custom engine resolves %s',
  resolveInput('hello world', customs) === 'https://lite.duckduckgo.com/lite/?q=hello%20world',
);
check(
  'resolveSearchEngine marks custom',
  resolveSearchEngine(customs).custom === true && resolveSearchEngine(customs).label === 'DDG Lite',
);
check(
  'custom engine without %s falls back to DuckDuckGo',
  resolveInput('hello world', {
    searchEngine: 'custom:broken',
    customSearchEngines: [{ id: 'broken', name: 'Broken', url: 'https://example.com/search' }],
  }).includes('duckduckgo.com'),
);
check(
  'unknown custom id falls back to DuckDuckGo',
  resolveInput('hello world', { searchEngine: 'custom:nope', customSearchEngines: [] }).includes('duckduckgo.com'),
);
check(
  'unknown engine id falls back to DuckDuckGo',
  resolveInput('hello world', { searchEngine: 'nosuchengine', customSearchEngines: [] }).includes('duckduckgo.com'),
);

// --- listSearchEngines ---
const listed = listSearchEngines(customs);
check('list has the 7 built-ins', listed.filter((e) => !e.id.startsWith('custom:')).length === 7);
check(
  'list includes the custom engine',
  listed.some((e) => e.id === 'custom:ddg-lite' && e.label === 'DDG Lite (custom)'),
);

// --- partitionForProfile (mirrors src/main/profiles.js) ---
check('default -> persist:main', partitionForProfile('default') === 'persist:main');
check('empty -> persist:main', partitionForProfile('') === 'persist:main');
check('work -> persist:profile-work', partitionForProfile('work') === 'persist:profile-work');

console.log(`\nlb.test.mjs: ${n} passed, 0 failed`);
