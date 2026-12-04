import React, { useEffect, useRef } from 'react';

/**
 * FindBar — in-page search (Ctrl+F).
 *
 * The bar itself is dumb: App owns the search (webview.findInPage) and
 * passes the live result { matches, activeMatchOrdinal } back in. The bar
 * only reports keystrokes and button clicks.
 *
 * Props:
 *  - open, query, result { matches, activeMatchOrdinal } | null
 *  - onQueryChange(text), onNext(), onPrev(), onClose()
 */
export default function FindBar({ open, query, result, onQueryChange, onNext, onPrev, onClose }) {
  const inputRef = useRef(null);

  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [open ]);

  if (!open) return null;

  const matches = result && typeof result.matches === 'number' ? result.matches : 0;
  const active = result && typeof result.activeMatchOrdinal === 'number' ? result.activeMatchOrdinal : 0;

  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-zinc-200 bg-white px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-950">
      <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Find in page</span>
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.shiftKey) onPrev();
            else onNext();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder="Search this page…"
        aria-label="Find in page"
        spellCheck={false}
        autoComplete="off"
        className="h-8 w-64 rounded-full border border-zinc-300 bg-zinc-100 px-3 text-sm text-zinc-900 outline-none focus:border-amber-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
      />
      <span className="min-w-12 text-center text-xs text-zinc-500 dark:text-zinc-400" aria-live="polite">
        {query ? (matches > 0 ? `${active}/${matches}` : '0/0') : ''}
      </span>
      <button
        type="button"
        aria-label="Previous match"
        title="Previous (Shift+Enter)"
        onClick={onPrev}
        disabled={!query || matches === 0}
        className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-200 disabled:opacity-30 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        ↑
      </button>
      <button
        type="button"
        aria-label="Next match"
        title="Next (Enter)"
        onClick={onNext}
        disabled={!query || matches === 0}
        className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-200 disabled:opacity-30 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        ↓
      </button>
      <button
        type="button"
        aria-label="Close find bar"
        title="Close (Esc)"
        onClick={onClose}
        className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        ×
      </button>
    </div>
  );
}
