import React from 'react';

/**
 * PasswordSaveBar — the "Save password?" prompt (v0.3.0).
 *
 * Shown when the webview preload reports a login submission
 * (login-detected) for an origin the vault has no entry for. Nothing is
 * saved until the user clicks Save; dismissing forgets the offered
 * credentials (they live only in App state until then, never on disk).
 *
 * Props:
 *  - entry: { origin, username } — the password itself is NOT displayed
 *  - onSave(), onDismiss()
 */
export default function PasswordSaveBar({ entry, onSave, onDismiss }) {
  if (!entry) return null;
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-amber-500/40 bg-amber-50 px-4 py-2 dark:border-amber-500/30 dark:bg-amber-950/40">
      <span className="shrink-0 text-base" aria-hidden="true">🔑</span>
      <span className="min-w-0 flex-1 text-sm text-zinc-800 dark:text-zinc-100">
        Save password for{' '}
        <span className="font-semibold">{entry.username || 'this account'}</span>
        {' '}on <span className="font-semibold">{entry.origin}</span> in the
        encrypted vault?
      </span>
      <button
        type="button"
        onClick={onSave}
        className="shrink-0 rounded-full bg-amber-500 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-amber-600"
      >
        Save
      </button>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 rounded-full px-3.5 py-1.5 text-sm text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        Not now
      </button>
    </div>
  );
}
