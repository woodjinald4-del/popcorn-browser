import React, { useState } from 'react';

function Favicon({ favicon, title }) {
  const [failed, setFailed] = useState(false);
  if (!favicon || failed) {
    return (
      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm bg-zinc-300 text-[10px] font-bold text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300">
        {(title || '?').charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      src={favicon}
      alt=""
      className="h-4 w-4 shrink-0 rounded-sm"
      onError={() => setFailed(true)}
      draggable={false}
    />
  );
}

export default function TabBar({ tabs, activeId, onSelect, onClose, onNew, onReorder, isPrivate }) {
  const [dragId, setDragId] = useState(null);

  return (
    <div
      className={
        'flex items-end gap-1 border-b px-2 pt-1.5 ' +
        (isPrivate
          ? 'border-violet-300 bg-violet-100/70 dark:border-violet-900 dark:bg-violet-950'
          : 'border-zinc-200 bg-zinc-200/70 dark:border-zinc-800 dark:bg-zinc-900')
      }
    >
      <div className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div
              key={tab.id}
              draggable
              onDragStart={(e) => {
                setDragId(tab.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId && dragId !== tab.id) onReorder(dragId, tab.id);
                setDragId(null);
              }}
              onDragEnd={() => setDragId(null)}
              onClick={() => onSelect(tab.id)}
              title={tab.title || tab.url}
              className={
                'group flex h-9 w-48 min-w-0 shrink-0 cursor-pointer select-none items-center gap-2 rounded-t-lg px-2.5 text-sm ' +
                (active
                  ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-100'
                  : 'text-zinc-600 hover:bg-zinc-300/60 dark:text-zinc-400 dark:hover:bg-zinc-800')
              }
            >
              <Favicon favicon={tab.favicon} title={tab.title} />
              <span className="min-w-0 flex-1 truncate">
                {tab.suspended ? '💤 ' : ''}
                {tab.loading ? '⟳ ' : ''}
                {tab.title || tab.url || 'New Tab'}
              </span>
              {tab.blockedCount > 0 && (
                <span
                  className="shrink-0 rounded-full bg-emerald-600/15 px-1.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400"
                  title={`${tab.blockedCount} ads/trackers blocked`}
                >
                  {tab.blockedCount}
                </span>
              )}
              <button
                type="button"
                aria-label={`Close tab ${tab.title || tab.url}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(tab.id);
                }}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-300 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="New tab"
        onClick={onNew}
        className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-lg leading-none text-zinc-600 hover:bg-zinc-300 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        +
      </button>
    </div>
  );
}
