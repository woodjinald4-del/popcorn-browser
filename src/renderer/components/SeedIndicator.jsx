import React, { useState } from 'react';

/**
 * SeedIndicator — the visible face of the PopCorn Seed system (see SEED.md).
 *
 * Shows, for the active profile: how many tabs are currently asleep
 * (suspended — their webview discarded, URL/title kept) and an ESTIMATED
 * amount of memory freed by sleeping them. The estimate is honest about
 * being an estimate: ~60 MB per sleeping tab (a typical Chromium renderer
 * for a normal page), labelled "est." — the real number varies per page.
 * The live process total (from the main process) is shown in the tooltip.
 *
 * Clicking the chip sleeps every inactive tab right now (same check the
 * automatic timer runs), instead of waiting for the configured timeout.
 *
 * Props:
 *  - suspendedCount, totalTabs, memoryMB (live process total, or null)
 *  - onSleepNow()
 */
const EST_MB_PER_SLEEPING_TAB = 60;

export default function SeedIndicator({ suspendedCount, totalTabs, memoryMB, onSleepNow }) {
  const [open, setOpen] = useState(false);
  const savedEst = suspendedCount * EST_MB_PER_SLEEPING_TAB;

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="PopCorn Seed: sleeping tabs and memory saved"
        title="PopCorn Seed — sleeping tabs save memory. Click for details."
        className="flex h-8 items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
      >
        <span aria-hidden="true">🌱</span>
        <span>
          {suspendedCount > 0
            ? `${suspendedCount} dòmi · ~${savedEst} MB`
            : 'Seed'}
        </span>
      </button>

      {open && (
        <div className="absolute right-0 top-9 z-50 w-72 rounded-xl border border-zinc-200 bg-white p-3 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            🌱 PopCorn Seed
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            Tabs you have not used in a while fall asleep like seeds — their
            page is unloaded to save memory, and they wake up the moment you
            click them again. Nothing is lost: the URL, title and favicon
            stay, and the tab reloads on wake.
          </p>
          <dl className="mt-2 space-y-1 text-xs text-zinc-700 dark:text-zinc-200">
            <div className="flex justify-between">
              <dt>Sleeping tabs</dt>
              <dd className="font-semibold">
                {suspendedCount} of {totalTabs}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Memory saved (est.)</dt>
              <dd className="font-semibold">~{savedEst} MB</dd>
            </div>
            <div className="flex justify-between">
              <dt>Browser memory now</dt>
              <dd className="font-semibold">
                {typeof memoryMB === 'number' ? `~${memoryMB} MB` : '…'}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            The saved figure is an estimate (~{EST_MB_PER_SLEEPING_TAB} MB per
            sleeping tab); real pages vary. Change the sleep delay in
            Settings → General → Suspend inactive tabs.
          </p>
          <button
            type="button"
            onClick={() => {
              if (typeof onSleepNow === 'function') onSleepNow();
              setOpen(false);
            }}
            className="mt-3 h-8 w-full rounded-full bg-amber-500 text-xs font-semibold text-white hover:bg-amber-600"
          >
            Mete tout onglè yo dòmi kounye a
          </button>
        </div>
      )}
    </div>
  );
}
