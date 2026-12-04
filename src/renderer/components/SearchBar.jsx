import React from 'react';

/**
 * SearchBar — the always-visible search bar in the second toolbar row
 * (v0.3.0). Searches with the configured search engine (Settings →
 * Search engine); Ctrl+K focuses it. It is a search box, not a second
 * address bar: anything typed here is treated as a search query unless
 * it is a URL.
 *
 * Props:
 *  - inputRef (React ref, owned by App so Ctrl+K can focus it)
 *  - engineLabel (e.g. "DuckDuckGo")
 *  - onSearch(query)
 */
export default function SearchBar({ inputRef, engineLabel, onSearch }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-zinc-300 bg-zinc-100 px-3 dark:border-zinc-700 dark:bg-zinc-900">
      <span className="shrink-0 text-sm text-zinc-500 dark:text-zinc-400" aria-hidden="true">
        🔍
      </span>
      <input
        ref={inputRef}
        type="search"
        placeholder={`Search with ${engineLabel || 'your search engine'}…  (Ctrl+K)`}
        aria-label="Search the web"
        spellCheck={false}
        autoComplete="off"
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const value = e.target.value;
            if (value.trim()) {
              onSearch(value);
              e.target.select();
            }
          } else if (e.key === 'Escape') {
            e.target.value = '';
            e.target.blur();
          }
        }}
        className="h-8 min-w-0 flex-1 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
      />
      <button
        type="button"
        aria-label="Search"
        title={`Search with ${engineLabel || 'your search engine'}`}
        onClick={() => {
          const el = inputRef && inputRef.current;
          if (el && el.value.trim()) {
            onSearch(el.value);
            el.select();
          } else if (el) {
            el.focus();
          }
        }}
        className="flex h-7 shrink-0 items-center rounded-full bg-amber-500 px-3 text-xs font-semibold text-white hover:bg-amber-600"
      >
        Search
      </button>
    </div>
  );
}
