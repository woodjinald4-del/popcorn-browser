import React from 'react';
import { hostOf } from '../lib/lb.js';

const NAV_ITEMS = [
  { id: 'browser', label: 'Browser', icon: '🌐' },
  { id: 'history', label: 'History', icon: '🕘' },
  { id: 'downloads', label: 'Downloads', icon: '⬇' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];

export default function SidePanel({
  open,
  view,
  onNavigate,
  bookmarks,
  onOpenBookmark,
  onRemoveBookmark,
  onClose,
}) {
  if (!open) return null;
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <span className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">PopCorn Browser</span>
        <button
          type="button"
          aria-label="Close side panel"
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          ×
        </button>
      </div>

      <nav className="flex flex-col gap-0.5 p-2">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.id)}
            className={
              'flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm ' +
              (view === item.id
                ? 'bg-zinc-200 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800/70')
            }
          >
            <span>{item.icon}</span>
            {item.label}
          </button>
        ))}
      </nav>

      <div className="border-t border-zinc-200 px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
        Bookmarks
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!bookmarks || bookmarks.length === 0 ? (
          <p className="px-2 py-2 text-xs text-zinc-500 dark:text-zinc-400">
            No bookmarks yet. Use the ★ in the address bar to save the current page.
          </p>
        ) : (
          bookmarks.map((bm) => (
            <div
              key={bm.id}
              className="group flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
            >
              <button
                type="button"
                onClick={() => onOpenBookmark(bm.url)}
                title={bm.url}
                className="min-w-0 flex-1 truncate text-left"
              >
                ★ {bm.title || hostOf(bm.url) || bm.url}
              </button>
              <button
                type="button"
                aria-label={`Remove bookmark ${bm.title || bm.url}`}
                onClick={() => onRemoveBookmark(bm.id)}
                className="hidden h-5 w-5 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-300 hover:text-zinc-900 group-hover:flex dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
              >
                ×
              </button>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
