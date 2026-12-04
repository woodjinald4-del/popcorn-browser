import React from 'react';

/**
 * ExtensionManager — PopCorn extensions (v0.3.0).
 *
 * PopCorn Browser runs ONLY PopCorn extensions: a folder with a
 * `popcorn.json` manifest and plain JavaScript content scripts, against
 * the small `window.popcorn` API (storage + tabs + runtime). Chrome
 * extensions (manifest.json) and the Chrome Web Store are gone — the
 * loader refuses manifest.json folders and lists them under "Refused"
 * with the reason, instead of failing silently. See
 * POPCORN-EXTENSIONS.md.
 *
 * Props:
 *  - `extensions` (array): [{ id, name, version, description, enabled,
 *    permissions, source }] as returned by `lb.ext.list()`.
 *  - `refused` (array): [{ id, name, reason }] — folders the loader
 *    skipped, with why.
 *  - `onToggle` (function): called with the full extension object when
 *    the user flips an extension's enable switch.
 *  - `onRemove` (function): called with the full extension object.
 *  - `onLoadUnpacked` (function): folder dialog; a Chrome folder is
 *    refused with an error message.
 *  - `onOpenFolder` (function): open the managed extensions folder.
 */
export default function ExtensionManager({
  extensions = [],
  refused = [],
  onToggle,
  onRemove,
  onLoadUnpacked,
  onOpenFolder,
}) {
  const list = Array.isArray(extensions) ? extensions : [];
  const refusedList = Array.isArray(refused) ? refused : [];

  const button =
    'rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-[13px] text-zinc-800 hover:bg-zinc-100 ' +
    'dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800';
  const dangerButton =
    'rounded-md border border-red-300 bg-red-50 px-3 py-1.5 text-[13px] text-red-700 hover:bg-red-100 ' +
    'dark:border-red-900 dark:bg-red-950 dark:text-red-300 dark:hover:bg-red-900/50';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          PopCorn Extensions
        </h3>
        <button type="button" onClick={onLoadUnpacked} className={button}>
          Load unpacked PopCorn extension
        </button>
        <button type="button" onClick={onOpenFolder} className={button}>
          Open extensions folder
        </button>
      </div>

      <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
        PopCorn extensions are folders with a <code>popcorn.json</code>{' '}
        manifest and plain JavaScript content scripts, running against the
        small <code>window.popcorn</code> API (storage, tabs, runtime).
        Chrome extensions (<code>manifest.json</code>) and the Chrome Web
        Store are not supported — a folder with a Chrome manifest is
        refused and listed below with the reason. Extensions run in the
        page, never with access to the browser UI or to your passwords.
      </p>

      {list.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          No PopCorn extensions installed yet. Load an unpacked one, or drop
          a folder with a <code>popcorn.json</code> into the extensions
          folder and reload this page.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((ext) => (
            <li
              key={ext.id}
              style={{ opacity: ext.enabled ? 1 : 0.65 }}
              className="flex items-start gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2.5 dark:border-zinc-700 dark:bg-zinc-950"
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-base"
              >
                🍿
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {ext.name || ext.id}
                  {ext.version ? (
                    <span className="font-normal text-zinc-500 dark:text-zinc-400">
                      {' '}— v{ext.version}
                    </span>
                  ) : null}
                </div>
                {ext.description && (
                  <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    {ext.description}
                  </div>
                )}
                <div className="mt-0.5 break-all text-xs text-zinc-500 dark:text-zinc-400">
                  {ext.id}
                </div>
                <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {Array.isArray(ext.permissions) && ext.permissions.length > 0
                    ? `Permissions: ${ext.permissions.join(', ')}`
                    : 'No permissions requested.'}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <label className="flex cursor-pointer items-center gap-1.5 text-[13px] text-zinc-700 dark:text-zinc-200">
                  <input
                    type="checkbox"
                    checked={Boolean(ext.enabled)}
                    onChange={() => {
                      if (typeof onToggle === 'function') onToggle(ext);
                    }}
                    aria-label={`${ext.enabled ? 'Disable' : 'Enable'} ${ext.name || ext.id}`}
                  />
                  {ext.enabled ? 'Enabled' : 'Disabled'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof onRemove === 'function') onRemove(ext);
                  }}
                  className={dangerButton}
                  aria-label={`Remove ${ext.name || ext.id}`}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {refusedList.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-3 py-2.5 dark:border-amber-500/30 dark:bg-amber-950/30">
          <h4 className="text-sm font-semibold text-amber-800 dark:text-amber-200">
            Refused folders ({refusedList.length})
          </h4>
          <ul className="mt-1 flex flex-col gap-1">
            {refusedList.map((r) => (
              <li key={r.id} className="text-xs leading-relaxed text-amber-800/90 dark:text-amber-200/90">
                <span className="font-semibold">{r.name || r.id}:</span> {r.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
