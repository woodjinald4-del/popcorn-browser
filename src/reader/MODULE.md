# Reader — module notes

## What it is

Distraction-free reading view: extract an article from the current tab with
Mozilla Readability, render it in a clean overlay with font-size and theme
controls, and read it aloud with the browser's speech synthesis.

## Public API

### Main process (`src/reader/index.js`)

```js
const reader = require('./src/reader/index.js');

// Once, in main:
reader.registerIpc(ipcMain);
// ...or, if renderer tab ids are not webContents ids:
reader.registerIpc(ipcMain, {
  getWebContentsByTabId: (tabId) => webContents.fromId(webview.getWebContentsId()),
});

// Directly:
const article = await reader.extractFromWebContents(webContents);
```

| Export | Signature | Notes |
|---|---|---|
| `extractFromWebContents(webContents)` | `async -> article \| null` | **Primary path.** Injects the Readability bundle into the page via `executeJavaScript`, clones the document, parses, returns `{ title, byline, contentHtml, textContent }` or `null`. |
| `registerIpc(ipcMain, options?)` | `-> void` | Wires **`lb.reader.extract(tabId)`** → article or `null`. `options.getWebContentsByTabId` maps renderer tab ids to webContents when they are not webContents ids. |
| `getReadabilitySource()` / `getReadabilitySourcePath()` | | Bundle source / path (main/tests). |

### Webview preload (`src/preload/reader.js`) — fallback path

Exposes `window.__LB_READER__ = { extract() }` in every webview, returning
the same `{ title, byline, contentHtml, textContent }` shape or `null`.
The renderer calls it with
`webview.executeJavaScript('window.__LB_READER__.extract()')`.

**Primary path is the main-process one** (`extractFromWebContents`): it does
not depend on the preload having loaded, and it works even if a page's CSP
or an extension interferes with the webview preload. Keep the preload as
the fallback and document which path the renderer uses.

## Contract note (deviation, deliberate)

ARCHITECTURE.md's IPC section says "Reader: renderer-side only (uses
`window.__LB_READER__` in the webview)". The task for this module — and the
renderer agent's assumption — requires a main-process channel
`lb.reader.extract(tabId)`, so this module implements **both**: the main IPC
exists and works (it is the primary path), and the preload fallback is kept
exactly as the architecture describes. Main must call `registerIpc(ipcMain)`'
otherwise the renderer-side `lb.reader.extract` call has no handler.

## ReaderView (`src/renderer/components/ReaderView.jsx`)

Props: `{ article, onClose, fontSize, theme, onFontSize, onTheme }`.

- **Sanitizing:** `article.contentHtml` is passed through the exported
  `sanitizeHtml()` (DOMParser-based: drops `<script>`, `<iframe>`,
  `<object>`, `<embed>`, `<form>`, `<svg>`, media elements, all `on*`
  attributes, `style` attributes, and `javascript:`/`vbscript:`/
  `data:text/html` URLs) before it reaches `dangerouslySetInnerHTML`.
  Raw HTML is never rendered. Links lose `target` and gain
  `rel="noopener noreferrer"`.
- **Typography:** serif article body, font size 14–28 px in 2 px steps
  (`A−` / `A+`), themes `light` / `dark` / `sepia`. `fontSize`/`theme` are
  controlled props when the parent passes `onFontSize`/`onTheme` (the parent
  should persist them to `settings.readerFontSize` /
  `settings.readerTheme`); otherwise the component manages them locally.
- **Text-to-speech:** `▶ Listen` / `■ Stop` using `window.speechSynthesis`.
  Text is split by the exported `chunkTextForSpeech()` into ~200-character
  utterances on sentence boundaries (over-long sentences are hard-split on
  word boundaries) and spoken in sequence. Speech is cancelled on close and
  on unmount. If `speechSynthesis` is unavailable the button is hidden.
- Clicking the overlay backdrop closes the view; `Esc` handling is the
  parent's responsibility.

## Honest limits

- Readability only works on pages that **look like articles**. Home pages,
  search results, single-page apps, video pages, and paywalled articles
  usually return `null` — the parent should show "no readable article" and
  keep the normal page, not retry or fake content.
- Extraction is a heuristic parse of the live DOM: bylines, figures, and
  pull-quotes can be dropped or mis-attributed, and images keep their
  remote `https:` sources (they load from the network when the overlay
  renders).
- Readability clones the document before parsing, so the live page is never
  modified by extraction.
- TTS quality depends on the OS voices installed on the machine; there is
  no bundled voice and no exact lip-sync or per-word highlighting.
- The main-process path injects ~90 KB of Readability source into the page
  on each extraction; that is per-extraction, not per page load, and only
  when the user opens Reader view.

## Integration notes for the core agent

1. Call `reader.registerIpc(ipcMain)` in main. If renderer tab ids are not
   webContents ids, pass `getWebContentsByTabId`.
2. Attach `src/preload/reader.js` as a webview preload alongside
   `src/preload/video-detect.js` (ARCHITECTURE.md preload section).
3. Packaging: `@mozilla/readability` must be resolvable at runtime from
   both `src/reader/index.js` (main) and `src/preload/reader.js` (webview
   preload), i.e. the production `node_modules` must be included in the
   packaged app.
