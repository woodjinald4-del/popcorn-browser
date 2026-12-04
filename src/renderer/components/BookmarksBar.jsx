import React from 'react';
import { hostOf } from '../lib/lb.js';

export default function BookmarksBar({ bookmarks, onOpen, onRemove }) {
  if (!bookmarks || bookmarks.length === 0) return null;
  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-zinc-200 bg-white px-2 py-1 dark:border-zinc-800 dark:bg-zinc-950">
      {bookmarks.map((bm) => (
        <span
          key={bm.id}
          className="group flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <button
            type="button"
            onClick={() => onOpen(bm.url)}
            title={bm.url}
            className="max-w-44 truncate text-left"
          >
            ★ {bm.title || hostOf(bm.url) || bm.url}
          </button>
          <button
            type="button"
            aria-label={`Remove bookmark ${bm.title || bm.url}`}
            onClick={() => onRemove(bm.id)}
            className="hidden h-4 w-4 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-300 hover:text-zinc-900 group-hover:flex dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
          >
            ×
          </button>
        </span>
      ))}
    </div>
  );
}
