import React, { useEffect, useMemo, useRef, useState } from 'react';

/**
 * ReaderView — clean reading overlay for an extracted article.
 *
 * Props:
 *  - `article` { title, byline, contentHtml, textContent } — as returned by
 *    `lb.reader.extract(tabId)` / `window.__LB_READER__.extract()`. Rendered
 *    only after sanitising (see `sanitizeHtml`); raw HTML is NEVER passed to
 *    `dangerouslySetInnerHTML`.
 *  - `onClose` (): close the overlay (also stops any text-to-speech).
 *  - `fontSize` (number, px) and `onFontSize(size)`: font-size control.
 *    Buttons clamp to 14–28 px in steps of 2.
 *  - `theme` ('light' | 'dark' | 'sepia') and `onTheme(theme)`: theme control.
 *    If `onFontSize` / `onTheme` are not provided, the component manages the
 *    value locally as a fallback.
 *
 * Text-to-speech uses `window.speechSynthesis`. Long text is split into
 * ~200-character utterances (on sentence boundaries where possible) and
 * spoken in sequence; a stop button cancels playback. Speech is also
 * cancelled automatically when the overlay closes or unmounts.
 *
 * Self-contained inline styles: no dependency on the renderer's Tailwind
 * setup.
 */

const THEMES = {
  light: {
    overlay: 'rgba(0, 0, 0, 0.45)',
    background: '#fdfcf9',
    surface: '#ffffff',
    text: '#222222',
    muted: '#6b6b6b',
    border: '#e3ded2',
    accent: '#2f6f4f',
    button: '#f0ede4',
  },
  dark: {
    overlay: 'rgba(0, 0, 0, 0.6)',
    background: '#1e1e1e',
    surface: '#262626',
    text: '#e8e6e1',
    muted: '#a3a3a3',
    border: '#3a3a3a',
    accent: '#7bc8a4',
    button: '#333333',
  },
  sepia: {
    overlay: 'rgba(60, 45, 20, 0.45)',
    background: '#f4ecd8',
    surface: '#fbf6e9',
    text: '#433422',
    muted: '#7a6a52',
    border: '#ddd0b4',
    accent: '#8a6d3b',
    button: '#eadfc6',
  },
};

const MIN_FONT_SIZE = 14;
const MAX_FONT_SIZE = 28;
const TTS_CHUNK_CHARS = 200;

const REMOVED_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'link',
  'meta',
  'base',
  'style',
  'noscript',
  'svg',
  'video',
  'audio',
  'canvas',
]);

/**
 * Small, dependency-free HTML sanitizer for Readability output.
 * Parses the HTML, drops dangerous elements entirely, strips event-handler
 * attributes (`on*`), `style` attributes, and `javascript:`/`data:text/html`
 * URLs, then returns the cleaned markup. Anything the parser cannot handle
 * safely results in an empty string.
 */
export function sanitizeHtml(html) {
  if (!html || typeof html !== 'string') {
    return '';
  }
  if (typeof DOMParser === 'undefined') {
    return '';
  }
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const elements = doc.querySelectorAll('*');
    elements.forEach((el) => {
      const tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (REMOVED_TAGS.has(tag)) {
        el.remove();
        return;
      }
      for (const attr of Array.from(el.attributes || [])) {
        const name = attr.name.toLowerCase();
        const value = String(attr.value || '').trim().toLowerCase();
        if (
          name.startsWith('on') ||
          name === 'style' ||
          name === 'href' ||
          name === 'src' ||
          name === 'action' ||
          name === 'formaction' ||
          name === 'xlink:href' ||
          name === 'srcset' ||
          name === 'background' ||
          name === 'poster'
        ) {
          if (
            name.startsWith('on') ||
            name === 'style' ||
            value.startsWith('javascript:') ||
            value.startsWith('vbscript:') ||
            value.startsWith('data:text/html')
          ) {
            el.removeAttribute(attr.name);
          }
        }
      }
      // `target` on links: force new-tab behaviour off — reader links open
      // in the browser tab, never inside the overlay.
      if (tag === 'a') {
        el.removeAttribute('target');
        el.setAttribute('rel', 'noopener noreferrer');
      }
    });
    return doc.body ? doc.body.innerHTML : '';
  } catch (_err) {
    return '';
  }
}

/** Split long text into ~200-char utterances, preferring sentence ends. */
export function chunkTextForSpeech(text, maxChars = TTS_CHUNK_CHARS) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return [];
  }
  const sentences = clean.split(/(?<=[.!?])\s+/);
  const chunks = [];
  let current = '';
  const pushCurrent = () => {
    if (current.trim()) {
      chunks.push(current.trim());
    }
    current = '';
  };
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      pushCurrent();
      // Hard-split an over-long sentence on word boundaries.
      const words = sentence.split(' ');
      let part = '';
      for (const word of words) {
        if ((part + ' ' + word).trim().length > maxChars && part) {
          chunks.push(part.trim());
          part = word;
        } else {
          part = part ? part + ' ' + word : word;
        }
      }
      if (part.trim()) {
        chunks.push(part.trim());
      }
      continue;
    }
    if (current && current.length + 1 + sentence.length > maxChars) {
      pushCurrent();
    }
    current = current ? current + ' ' + sentence : sentence;
  }
  pushCurrent();
  return chunks;
}

export default function ReaderView({
  article,
  onClose,
  fontSize,
  theme,
  onFontSize,
  onTheme,
}) {
  const [internalFontSize, setInternalFontSize] = useState(
    typeof fontSize === 'number' ? fontSize : 18,
  );
  const [internalTheme, setInternalTheme] = useState(theme || 'dark');
  const [speaking, setSpeaking] = useState(false);
  const speechQueueRef = useRef([]);
  const speechIndexRef = useRef(0);

  const effectiveFontSize = typeof fontSize === 'number' ? fontSize : internalFontSize;
  const effectiveTheme = theme || internalTheme;
  const palette = THEMES[effectiveTheme] || THEMES.dark;

  const cleanHtml = useMemo(
    () => sanitizeHtml(article ? article.contentHtml : ''),
    [article],
  );

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    speechQueueRef.current = [];
    speechIndexRef.current = 0;
    setSpeaking(false);
  };

  // Always stop speech when the overlay closes or unmounts.
  useEffect(() => stopSpeech, []);

  const startSpeech = () => {
    if (typeof window === 'undefined' || !window.speechSynthesis || !article) {
      return;
    }
    window.speechSynthesis.cancel();
    const chunks = chunkTextForSpeech(article.textContent || '');
    if (chunks.length === 0) {
      return;
    }
    speechQueueRef.current = chunks;
    speechIndexRef.current = 0;
    setSpeaking(true);
    const speakNext = () => {
      const index = speechIndexRef.current;
      if (index >= speechQueueRef.current.length) {
        setSpeaking(false);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(speechQueueRef.current[index]);
      utterance.onend = () => {
        speechIndexRef.current += 1;
        speakNext();
      };
      utterance.onerror = () => {
        setSpeaking(false);
      };
      window.speechSynthesis.speak(utterance);
    };
    speakNext();
  };

  const changeFontSize = (delta) => {
    const next = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, effectiveFontSize + delta));
    if (typeof onFontSize === 'function') {
      onFontSize(next);
    } else {
      setInternalFontSize(next);
    }
  };

  const changeTheme = (next) => {
    if (typeof onTheme === 'function') {
      onTheme(next);
    } else {
      setInternalTheme(next);
    }
  };

  const close = () => {
    stopSpeech();
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  if (!article) {
    return null;
  }

  const speechSupported =
    typeof window !== 'undefined' && Boolean(window.speechSynthesis);

  const controlButton = {
    padding: '6px 10px',
    border: `1px solid ${palette.border}`,
    borderRadius: 6,
    backgroundColor: palette.button,
    color: palette.text,
    fontSize: 13,
    cursor: 'pointer',
  };

  return (
    <div
      role="dialog"
      aria-label="Reader view"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        backgroundColor: palette.overlay,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        overflowY: 'auto',
        padding: '32px 16px',
        boxSizing: 'border-box',
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          close();
        }
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 720,
          backgroundColor: palette.background,
          color: palette.text,
          borderRadius: 12,
          border: `1px solid ${palette.border}`,
          boxShadow: '0 12px 40px rgba(0, 0, 0, 0.35)',
          padding: '28px 32px 40px',
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            marginBottom: 20,
            paddingBottom: 16,
            borderBottom: `1px solid ${palette.border}`,
          }}
        >
          <button type="button" onClick={() => changeFontSize(-2)} style={controlButton} aria-label="Decrease font size">
            A−
          </button>
          <button type="button" onClick={() => changeFontSize(2)} style={controlButton} aria-label="Increase font size">
            A+
          </button>
          {['light', 'dark', 'sepia'].map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => changeTheme(name)}
              aria-pressed={effectiveTheme === name}
              style={{
                ...controlButton,
                fontWeight: effectiveTheme === name ? 700 : 400,
                borderColor: effectiveTheme === name ? palette.accent : palette.border,
                color: effectiveTheme === name ? palette.accent : palette.text,
                textTransform: 'capitalize',
              }}
            >
              {name}
            </button>
          ))}
          {speechSupported && (
            <button
              type="button"
              onClick={speaking ? stopSpeech : startSpeech}
              style={{ ...controlButton, marginLeft: 'auto' }}
              aria-label={speaking ? 'Stop reading aloud' : 'Read aloud'}
            >
              {speaking ? '■ Stop' : '▶ Listen'}
            </button>
          )}
          <button
            type="button"
            onClick={close}
            style={{ ...controlButton, marginLeft: speechSupported ? 0 : 'auto' }}
            aria-label="Close reader view"
          >
            ✕ Close
          </button>
        </div>

        {article.title ? (
          <h1
            style={{
              fontFamily: "Georgia, 'Times New Roman', serif",
              fontSize: effectiveFontSize + 10,
              lineHeight: 1.25,
              margin: '0 0 8px',
              color: palette.text,
            }}
          >
            {article.title}
          </h1>
        ) : null}
        {article.byline ? (
          <p style={{ color: palette.muted, fontSize: 14, margin: '0 0 24px' }}>{article.byline}</p>
        ) : null}

        {cleanHtml ? (
          <div
            style={{
              fontFamily: "Georgia, 'Times New Roman', serif",
              fontSize: effectiveFontSize,
              lineHeight: 1.7,
              color: palette.text,
              wordWrap: 'break-word',
            }}
            dangerouslySetInnerHTML={{ __html: cleanHtml }}
          />
        ) : (
          <p style={{ color: palette.muted, fontSize: effectiveFontSize }}>
            No readable article content could be extracted from this page.
          </p>
        )}
      </div>
    </div>
  );
}
