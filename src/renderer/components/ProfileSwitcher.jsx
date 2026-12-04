import React, { useEffect, useRef, useState } from 'react';

/**
 * ProfileSwitcher — switch between PopCorn Profiles (v0.3.0).
 *
 * Each profile is a separate account set (its own session partition,
 * cookies, storage and password vault), so Google in one profile and
 * Yahoo in another never mix. Switching profiles switches the visible
 * tab strip to that profile's tabs; a signed-in account stays signed in
 * because the partition is permanent (persist:).
 *
 * Props:
 *  - profiles: [{ id, name, color }]
 *  - activeId
 *  - onSwitch(id)
 *  - onManage() — open Settings, scrolled to the Profiles section
 */
export default function ProfileSwitcher({ profiles, activeId, onSwitch, onManage }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const list = Array.isArray(profiles) ? profiles : [];
  const active = list.find((p) => p.id === activeId) || list[0] || null;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open ]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Switch profile"
        aria-haspopup="menu"
        aria-expanded={open}
        title={active ? `Profile: ${active.name}` : 'Profiles'}
        className="flex h-8 items-center gap-1.5 rounded-full border border-zinc-300 bg-zinc-100 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
      >
        <span
          aria-hidden="true"
          className="h-3 w-3 rounded-full"
          style={{ backgroundColor: (active && active.color) || '#F59E0B' }}
        />
        <span className="max-w-24 truncate">{active ? active.name : 'Profile'}</span>
        <span aria-hidden="true" className="text-[10px]">▾</span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Profiles"
          className="absolute right-0 top-9 z-50 w-64 rounded-xl border border-zinc-200 bg-white py-1.5 shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
        >
          {list.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                if (typeof onSwitch === 'function') onSwitch(p.id);
              }}
              className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <span
                aria-hidden="true"
                className="h-3 w-3 shrink-0 rounded-full"
                style={{ backgroundColor: p.color || '#F59E0B' }}
              />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {p.id === activeId && (
                <span className="shrink-0 text-xs font-semibold text-amber-600 dark:text-amber-400">
                  Active
                </span>
              )}
            </button>
          ))}
          <div className="mx-2 my-1 border-t border-zinc-200 dark:border-zinc-700" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              if (typeof onManage === 'function') onManage();
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <span aria-hidden="true" className="w-3 text-center">⚙</span>
            Manage profiles…
          </button>
        </div>
      )}
    </div>
  );
}
