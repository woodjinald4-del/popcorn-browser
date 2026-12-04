# Creating PopCorn Extensions

PopCorn Browser v0.3.0 runs its **own** extension system. A PopCorn
extension is a folder with a `popcorn.json` manifest and plain JavaScript
content scripts, talking to the small `window.popcorn` API (storage, tabs,
runtime). There is no Chrome Web Store, no `manifest.json`, and no
`chrome.*` APIs — see [Rules](#rules) below.

This guide is written against the real loader
(`src/popcorn-extensions/index.js`), the real API shim
(`src/preload/popcorn-api.js`), and the real demo extension
(`demo-extensions/seed-chip/`). Every code example here matches that code.

## 1. Anatomy of an extension

```
my-extension/
  popcorn.json     # manifest (required)
  content.js       # content script (referenced from the manifest)
```

That is all an extension needs. You can add more script files and
reference them all from `content_scripts[].js`.

## 2. The `popcorn.json` manifest

### Complete example

```json
{
  "id": "my-extension",
  "name": "My Extension",
  "version": "1.0.0",
  "description": "What it does, in one sentence.",
  "permissions": ["storage", "tabs"],
  "content_scripts": [
    {
      "matches": ["https://example.com/*"],
      "js": ["content.js"],
      "run_at": "document_idle"
    }
  ]
}
```

### Fields

| Field | Required | Rules |
| ----- | -------- | ----- |
| `id` | Yes | String. Lowercase letters, digits, `-` or `_` only, and it must start with a letter or digit: `/^[a-z0-9][a-z0-9_-]{0,63}$/`. In the managed extensions folder, the `id` **must match the folder name** (see §7). |
| `name` | Yes | Non-empty string. Shown in Settings → Extensions. |
| `version` | Yes | String in `X.Y.Z` form, e.g. `"1.0.0"`. |
| `description` | No | String, default `""`. Shown under the name. |
| `permissions` | No | Array. Only `"storage"` and `"tabs"` exist in v0.3.0 — any other value makes the manifest invalid. Defaults to `[]` (no permissions). |
| `content_scripts` | No | Array of objects (see below). Defaults to `[]` — an extension with no content scripts loads fine but does nothing on pages. |

Each `content_scripts` entry:

| Field | Required | Rules |
| ----- | -------- | ----- |
| `matches` | Yes | Non-empty array of URL globs (see §3). |
| `js` | Yes | Non-empty array of file names. Each must be a safe relative path: no `..`, no absolute paths. |
| `run_at` | No | `"document_idle"` (default) or `"document_start"`. **Note:** v0.3.0 accepts `"document_start"` in the manifest, but scripts are always injected on `did-finish-load` (document_idle) — see §4. |

A manifest that breaks any of these rules is invalid, and the folder is
listed under "Refused folders" in Settings → Extensions with the reason
(e.g. `popcorn.json pa valid: missing "id" (string)` — the reason text is
shown as-is by the loader).

## 3. URL match globs

`matches` entries are globs, matched case-insensitively against the full
page URL. `*` matches any run of characters, including `/` and `.`:

| Glob | Matches |
| ---- | ------- |
| `"*://*/*"` | Every web page (any scheme, host, and path). |
| `"https://example.com/*"` | Any page on `example.com` over HTTPS. |
| `"https://*.example.com/*"` | Any subdomain of `example.com` over HTTPS. |
| `"https://example.com/articles/*"` | Only pages under `/articles/` on `example.com`. |

A content script only runs when **at least one** glob in its entry matches
the page URL. Note that injection itself only happens for `http://` and
`https://` URLs (see §4), so `"*://*/*"` effectively means "every web
page".

## 4. Content scripts: how they run

- **When:** on `did-finish-load` — after the page has finished loading
  (document_idle). There is no `document_start` injection in v0.3.0,
  even if the manifest says so.
- **Where:** in the page's **main world** (the same JavaScript context as
  the page itself), injected with `executeJavaScript` into the tab's
  webview. Your script can read and change the DOM like any page script.
- **Which pages:** only `http://` and `https://` pages, only for enabled
  extensions, only when a `matches` glob fits.
- **Fresh reads:** the loader reads each script file from disk on every
  navigation. Edit a script, reload the page, and the new code runs — no
  browser restart needed.
- **One script, one identity:** before your code runs, the browser sets
  `window.__popcornExtensionId` and `window.popcorn.runtime.id` to your
  extension's id, so `window.popcorn` always names the extension whose
  script is currently executing.
- **Failures are contained:** if your script throws, the error is logged
  and the tab keeps working; other extensions' scripts still run.
- **The API may be absent:** `window.popcorn` is injected by the preload
  as a `<script>` element at document-start. A page that blocks script
  injection simply has no `window.popcorn`. Always guard your entry
  point (the demo does: `if (!window.popcorn) return;`).
- **Wrap your code in an IIFE:** content scripts share the page's global
  scope, so wrap everything in `(function () { ... })();` to avoid
  colliding with the page's (or another extension's) globals.

## 5. The `window.popcorn` API (v0.3.0)

This is the **complete** API. There are no other methods — calling
anything else rejects the Promise with
`Unknown popcorn API method: <method>`.

All methods return Promises.

### `popcorn.runtime.id`

A string: the id of the extension whose content script is currently
running. It is set by the browser before your script executes — do not
set it yourself.

### `popcorn.runtime.version`

A string: the PopCorn extensions API version, currently `"0.3.0"`.

### `popcorn.storage.local.get(keys)`

Reads your extension's private JSON store.

```js
const all = await window.popcorn.storage.local.get();
// -> { "visits:https://example.com": 4, ... } (the whole store)

const one = await window.popcorn.storage.local.get("visits:https://example.com");
// -> { "visits:https://example.com": 4 }   (an object, not the raw value)

const some = await window.popcorn.storage.local.get(["a", "b"]);
// -> { "a": 1, "b": undefined }            (missing keys are undefined)
```

- No argument (or `null`): returns the **whole store** as an object.
- A string: returns `{ [key]: value }` — an object with one key.
- An array of strings: returns an object with those keys.
- Missing keys resolve to `undefined`, never an error.
- The store is a plain JSON file per extension:
  `<userData>/popcorn-extensions-data/<id>.json`
  (on Linux, `~/.config/PopCorn Browser/popcorn-extensions-data/<id>.json`).
  **It is NOT encrypted — never store passwords or secrets there.**
  Passwords belong in the browser's encrypted vault, which extensions
  cannot touch.

### `popcorn.storage.local.set(items)`

Merges key/value pairs into your store.

```js
await window.popcorn.storage.local.set({ "visits:https://example.com": 5 });
// resolves { ok: true }
```

- `items` must be a plain object (not an array); otherwise the Promise
  rejects.
- Values must be JSON-serialisable (strings, numbers, booleans, `null`,
  plain objects/arrays). Existing keys you do not mention are kept.

### `popcorn.storage.local.remove(keys)`

Deletes one or more keys.

```js
await window.popcorn.storage.local.remove("visits:https://example.com");
await window.popcorn.storage.local.remove(["a", "b"]);
// resolves { ok: true }
```

- `keys` is a string or an array of strings. Removing a key that does
  not exist is fine.

### `popcorn.tabs.create({ url })`

Opens a URL in a new tab in the same window.

```js
await window.popcorn.tabs.create({ url: "https://example.com/help" });
// resolves { ok: true }
```

- `url` is required: calling `tabs.create()` with no URL opens nothing
  (the call still resolves `{ ok: true }`).

### Permissions — declared, not enforced (v0.3.0)

The manifest's `permissions` array (`"storage"`, `"tabs"`) is validated
and shown in Settings → Extensions, but v0.3.0 does **not** gate API
calls by permission: a content script can call `storage` and `tabs`
methods whether or not its manifest lists the permission. Declare the
permissions your extension actually uses anyway — the list is what users
see, and later versions may enforce it.

## 6. Complete example: Seed Chip (step by step)

The demo extension in `demo-extensions/seed-chip/` shows a small
"🌱 PopCorn Seed · N visits" chip on every page and counts visits per
site with `popcorn.storage.local`. Build your own by copying it.

**Step 1 — the folder and manifest** (`demo-extensions/seed-chip/popcorn.json`):

```json
{
  "content_scripts": [
    { "js": ["content.js"], "matches": ["*://*/*"], "run_at": "document_idle" }
  ],
  "description": "Demo PopCorn extension: shows a small Seed chip on every page and counts your visits per site with popcorn.storage.local.",
  "id": "seed-chip",
  "name": "Seed Chip",
  "permissions": ["storage"],
  "version": "1.0.0"
}
```

**Step 2 — the content script** (`demo-extensions/seed-chip/content.js`,
shown in full — this is the exact shipped file):

```js
(function () {
  'use strict';

  if (!window.popcorn) return; // no PopCorn API on this page (e.g. blocked injection)

  var origin = '';
  try {
    origin = window.location.origin || '';
  } catch (e) {
    origin = '';
  }

  function showChip(visits) {
    try {
      if (document.getElementById('popcorn-seed-chip')) return;
      var chip = document.createElement('div');
      chip.id = 'popcorn-seed-chip';
      chip.textContent = '\u{1F331} PopCorn Seed \u00B7 ' + visits + (visits === 1 ? ' visit' : ' visits');
      chip.title = 'Seed Chip demo extension — visits to ' + origin + ' counted with popcorn.storage.local';
      chip.style.cssText =
        'position:fixed;left:12px;bottom:12px;z-index:2147483647;' +
        'background:#F59E0B;color:#fff;font:600 12px/1 system-ui,sans-serif;' +
        'padding:7px 12px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.25);' +
        'cursor:default;user-select:none;';
      document.body.appendChild(chip);
    } catch (e) {
      /* a page that forbids DOM writes simply gets no chip */
    }
  }

  var key = 'visits:' + origin;
  window.popcorn.storage.local
    .get(key)
    .then(function (res) {
      var count = (res && typeof res[key] === 'number' ? res[key] : 0) + 1;
      var items = {};
      items[key] = count;
      return window.popcorn.storage.local.set(items).then(function () {
        return count;
      });
    })
    .then(function (count) {
      if (document.body) showChip(count);
      else document.addEventListener('DOMContentLoaded', function () { showChip(count); });
    })
    .catch(function () {
      /* storage unavailable — still show the chip without a count */
      if (document.body) showChip(0);
    });
})();
```

How it works, line by line:

1. The IIFE keeps everything out of the page's global scope.
2. `if (!window.popcorn) return;` — bail out on pages where the API
   was not injected.
3. `origin` is the per-site key base (`https://example.com`).
4. `showChip(visits)` creates a fixed-position pill in the bottom-left
   corner, once per page (it returns early if the chip already exists).
5. `storage.local.get(key)` returns `{ [key]: count }` — note the
   result is an object, so the code reads `res[key]`, not `res` itself.
6. The count is incremented and written back with `storage.local.set`.
7. If `document.body` is not there yet, the chip waits for
   `DOMContentLoaded`; if storage fails entirely, the chip still shows
   with a count of 0.

**Step 3 — load it** (see §7): Settings → Extensions →
"Load unpacked PopCorn extension" → pick `demo-extensions/seed-chip`.
Open any website: the chip appears bottom-left, and the count grows by
one on every visit to the same origin.

**Step 4 — make it yours:** copy the folder, change `id` (and the
folder name — they must match once installed), `name`, `description`,
and `version`, then change `matches` to your site and rewrite
`content.js`. Keep the `if (!window.popcorn) return;` guard and the
IIFE wrapper.

## 7. Loading and testing an extension

**Load unpacked (recommended):**

1. Open Settings → Extensions.
2. Click **"Load unpacked PopCorn extension"** and pick your extension
   folder.
3. The browser **copies** the folder into the managed directory
   (`<userData>/popcorn-extensions/<id>/`, on Linux
   `~/.config/PopCorn Browser/popcorn-extensions/<id>/`) and lists it.
   Your original source folder is never modified — "Remove" deletes
   only the managed copy.
4. The source folder's own name does **not** have to match the manifest
   `id` — the copy lands under the manifest `id`. But once installed,
   the managed folder name must equal the `id`, or the loader refuses
   it on the next scan.

**Manual install:** copy (or move) the folder into the managed
extensions directory yourself (the "Open extensions folder" button
opens it), then reload the Settings → Extensions page. The loader
re-scans the directory each time the list is shown.

**Enable / disable:** each extension has a checkbox in Settings →
Extensions. A disabled extension's content scripts do not run and its
storage is untouched. The enabled/disabled state survives restarts.

**Remove:** the "Remove" button deletes the managed copy (never your
source folder) and forgets the disabled state.

**Testing loop:**

1. Load the extension, open a page its `matches` glob covers, and look
   for its effect.
2. Edit a content script, reload the page — the loader reads scripts
   fresh from disk on every navigation, so no restart is needed.
3. If you change `popcorn.json`, reload the Settings → Extensions page
   (the list re-scans) or restart the browser; the manifest is read
   during the scan, not on every navigation.
4. To inspect stored data, open
   `<userData>/popcorn-extensions-data/<id>.json` — it is plain JSON.

**What happens with a Chrome `manifest.json`:**

- Picking a folder that contains a Chrome `manifest.json` in "Load
  unpacked" shows an error dialog and loads **nothing** — even if the
  folder also contains a valid `popcorn.json`.
- If such a folder somehow lands in the managed directory, it appears
  under **"Refused folders"** in Settings → Extensions, with the
  reason, instead of loading silently. To fix it: delete `manifest.json`
  from the folder and write a `popcorn.json` instead (see §9).

## 8. Packaging an extension for sharing

There is no extension store. Share an extension as a folder or a zip:

1. Put `popcorn.json` and every script it references in one folder.
2. Name the folder after the extension `id` (so the installed copy
   matches the `id` rule from §2).
3. Zip the **folder** (not just its contents), so unzipping produces a
   folder named after the `id`.
4. Tell the recipient to unzip it and use Settings → Extensions →
   "Load unpacked PopCorn extension" (§7).
5. Include a short README in the folder if the extension needs setup
   (extra files in the folder are ignored by the loader, as long as
   there is no `manifest.json` in it).
6. Bump `version` (`X.Y.Z`) for each release you share, and keep the
   `id` stable: storage lives in `<id>.json`, so changing the `id`
   orphans the old stored data.

## 9. Rules

- **PopCorn extensions only.** A folder with a Chrome `manifest.json`
  is refused, even next to a valid `popcorn.json`. There is no Chrome
  Web Store path and no `chrome.*` APIs.
- **Content scripts only.** No background pages, no service workers, no
  popup pages. An extension that needs to run in the background at all
  times is not supported in v0.3.0.
- **No browser UI, history, bookmarks, or password-vault access.**
  Content scripts run in the page and can only use `window.popcorn`.
- **Storage is plain JSON, not encrypted.** Never store passwords,
  tokens, or secrets with `storage.local`.
- **Scripts run at document_idle on http(s) pages only.** See §4.

## 10. Troubleshooting

| Symptom | Likely cause / fix |
| ------- | ------------------ |
| Extension does not appear in Settings → Extensions | No `popcorn.json` in the folder, or the managed folder name does not match the manifest `id`. Check the "Refused folders" section — it names the reason. |
| Folder listed under "Refused folders" | Read the reason shown. Common ones: invalid JSON, missing `id`/`name`/`version`, bad `version` format, unknown permission, empty `matches`/`js`, or a Chrome `manifest.json` in the folder. |
| "Load unpacked" shows an error dialog | Same as above — the dialog quotes the validation error or the Chrome-manifest refusal. Fix the folder and try again. |
| Script does not run on a page | Is the extension enabled? Does a `matches` glob cover the URL (check the scheme — only `http(s)` pages get scripts)? Is `window.popcorn` present (open DevTools and type `window.popcorn`)? |
| `storage.local.get("key")` returns an object | That is correct: `get` always resolves to an object — read `res["key"]`, as the Seed Chip example does (§6). |
| `tabs.create()` does nothing | `url` is required — pass `{ url: "https://…" }`. |
| Edited script has no effect | Reload the **page**, not the browser — scripts are re-read per navigation. If you edited `popcorn.json`, reload Settings → Extensions or restart. |
| A page looks broken after installing an extension | Disable the extension in Settings → Extensions. A throwing content script is contained (it cannot break the tab), but a script that rewrites the DOM can still change what you see. |
