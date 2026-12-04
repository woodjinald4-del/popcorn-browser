import React, { useEffect, useRef, useState } from 'react';
import { getLb } from '../lib/lb.js';

/**
 * HamburgerMenu — the browser's main menu, top-right of the toolbar.
 *
 * Exactly nine items, all wired (no dead entries):
 *   New Tab        -> opens a tab in this window
 *   New Window     -> opens a new browser window (main process)
 *   New Private Window -> opens a private window (in-memory session,
 *                         no history, no saved passwords)
 *   Bookmarks      -> opens the side panel, which lists the bookmarks
 *   History        -> History page
 *   Downloads      -> Downloads page
 *   Extensions     -> Settings page, scrolled to the Extensions section
 *   Settings       -> Settings page
 *   About PopCorn Browser -> small dialog with name, version and a tagline
 *
 * The dropdown closes on selection, on outside click, and on Escape.
 * The About dialog fetches the version from the main process
 * (lb.app.getVersion(), package.json) and falls back to '0.2.0' when the
 * bridge is unavailable (plain-browser dev).
 */
export default function HamburgerMenu({
  onNewTab,
  onNewWindow,
  onNewPrivateWindow,
  onOpenBookmarks,
  onOpenHistory,
  onOpenDownloads,
  onOpenExtensions,
  onOpenSettings,
}) {
  const [open, setOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [version, setVersion] = useState('0.2.0');
  const rootRef = useRef(null);

  // Close on outside click.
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

  const openAbout = async () => {
    setOpen(false);
    setAboutOpen(true);
    const lb = getLb();
    if (lb && lb.app && typeof lb.app.getVersion === 'function') {
      try {
        const v = await lb.app.getVersion();
        if (typeof v === 'string' && v) setVersion(v);
      } catch (_) {
        // keep the '0.1.0' fallback
      }
    }
  };

  // Every item closes the dropdown, then runs its action.
  const items = [
    { id: 'new-tab', label: 'New Tab', icon: '＋', action: onNewTab },
    { id: 'new-window', label: 'New Window', icon: '▢', action: onNewWindow },
    { id: 'new-private-window', label: 'New Private Window', icon: '🕶', action: onNewPrivateWindow },
    { id: 'bookmarks', label: 'Bookmarks', icon: '★', action: onOpenBookmarks },
    { id: 'history', label: 'History', icon: '🕘', action: onOpenHistory },
    { id: 'downloads', label: 'Downloads', icon: '⬇', action: onOpenDownloads },
    { id: 'extensions', label: 'Extensions', icon: '🧩', action: onOpenExtensions },
    { id: 'settings', label: 'Settings', icon: '⚙', action: onOpenSettings },
    { id: 'about', label: 'About PopCorn Browser', icon: 'ⓘ', action: openAbout },
  ];

  const itemCls =
    'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm ' +
    'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800';

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-label="Menu"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Menu"
        onClick={() => setOpen((v) => !v)}
        className={
          'flex h-8 w-8 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-200 ' +
          'dark:text-zinc-300 dark:hover:bg-zinc-800' +
          (open ? ' bg-zinc-200 dark:bg-zinc-800' : '')
        }
      >
        ☰
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Browser menu"
          className="absolute right-0 top-9 z-50 w-60 rounded-xl border border-zinc-200 bg-white py-1.5 shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                if (typeof item.action === 'function') item.action();
              }}
              className={itemCls}
            >
              <span className="w-5 shrink-0 text-center">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
      )}

      {aboutOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-96 rounded-xl bg-white p-5 shadow-xl dark:bg-zinc-900">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              About PopCorn Browser
            </h2>
            <p className="mt-3 text-sm text-zinc-700 dark:text-zinc-200">
              <span className="font-semibold">PopCorn Browser</span> — version {version}
            </p>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
              A fast, lightweight Linux web browser built with Electron, React and Vite.
            </p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setAboutOpen(false)}
                className="rounded-full bg-amber-500 px-4 py-2 text-sm font-medium text-white hover:bg-amber-600"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
