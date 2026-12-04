import React, { useMemo, useState } from 'react';
import { hostOf } from '../lib/lb.js';

function formatTime(visitedAt) {
  if (!visitedAt) return '';
  const d = new Date(visitedAt);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString();
}

export default function HistoryPage({ history, onOpen, onClear, onRemove }) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return history || [];
    return (history || []).filter(
      (h) =>
        (h.url || '').toLowerCase().includes(q) ||
        (h.title || '').toLowerCase().includes(q),
    );
  }, [history, query]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-zinc-950">
      <div className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">History</h1>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search history…"
          aria-label="Search history"
          className="ml-2 h-9 min-w-0 flex-1 rounded-full border border-zinc-300 bg-zinc-100 px-3 text-sm outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
        />
        <button
          type="button"
          onClick={onClear}
          disabled={!history || history.length === 0}
          className="h-9 shrink-0 rounded-full bg-red-600 px-3 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-40"
        >
          Clear history
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
            {query ? 'No history matches your search.' : 'No history yet.'}
          </p>
        ) : (
          <ul>
            {filtered.map((item) => (
              <li
                key={item.id}
                className="group flex items-center gap-3 border-b border-zinc-100 py-2 last:border-0 dark:border-zinc-900"
              >
                <button
                  type="button"
                  onClick={() => onOpen(item.url)}
                  title={item.url}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block truncate text-sm text-zinc-900 dark:text-zinc-100">
                    {item.title || item.url}
                  </span>
                  <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {hostOf(item.url)} · {formatTime(item.visitedAt)}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item.title || item.url} from history`}
                  onClick={() => onRemove(item.id)}
                  className="hidden h-6 w-6 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 group-hover:flex dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
