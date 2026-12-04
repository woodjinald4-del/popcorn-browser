import React, { useState } from 'react';

/**
 * PasswordManager — the vault management list (Settings → Passwords).
 *
 * Shows one row per saved credential: site (origin), username, and the
 * password hidden behind a per-row reveal toggle. Delete removes the
 * entry from the encrypted vault. Passwords are only held in this
 * component's state while the Settings page is open.
 *
 * Props:
 *  - entries: [{ id, origin, username, password, title, updatedAt }]
 *  - backend: 'safestorage' | 'local-key' | null (which backend protects
 *    the vault file — shown honestly so the user knows)
 *  - onDelete(id), onRefresh()
 */
export default function PasswordManager({ entries, backend, onDelete, onRefresh }) {
  const [revealed, setRevealed] = useState({});
  const list = Array.isArray(entries) ? entries : [];

  const backendText =
    backend === 'safestorage'
      ? 'Protected by the OS keychain (GNOME Keyring / KWallet / DPAPI).'
      : backend === 'local-key'
        ? 'Protected by AES-256-GCM with a local key file (no OS keychain was available).'
        : 'No vault file yet — save a password and one will be created.';

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{backendText}</p>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Passwords are stored encrypted — never in plain text. Sync needs a
        server, so the vault is local to this device for now (see README).
      </p>

      {list.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          No saved passwords yet. Sign in on a website and PopCorn will offer
          to save it.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((entry) => {
            const show = !!revealed[entry.id];
            return (
              <li
                key={entry.id}
                className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
              >
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-sm"
                >
                  🔑
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {entry.title || entry.origin}
                  </span>
                  <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {entry.username || '(no username)'} · {entry.origin}
                  </span>
                </span>
                <span className="w-28 shrink-0 truncate font-mono text-sm text-zinc-700 dark:text-zinc-200">
                  {show ? entry.password : '••••••••'}
                </span>
                <button
                  type="button"
                  onClick={() => setRevealed((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))}
                  aria-label={show ? 'Hide password' : 'Show password'}
                  className="shrink-0 rounded-md px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  {show ? 'Hide' : 'Show'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof onDelete === 'function') onDelete(entry.id);
                  }}
                  aria-label={`Delete password for ${entry.origin}`}
                  className="shrink-0 rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
                >
                  Delete
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div>
        <button
          type="button"
          onClick={() => {
            if (typeof onRefresh === 'function') onRefresh();
          }}
          className="rounded-full border border-zinc-300 px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          Refresh list
        </button>
      </div>
    </div>
  );
}
