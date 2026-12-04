import React, { useEffect, useRef, useState } from 'react';
import ShieldButton from './ShieldButton.jsx';
import HamburgerMenu from './HamburgerMenu.jsx';
import SearchBar from './SearchBar.jsx';
import SeedIndicator from './SeedIndicator.jsx';
import ProfileSwitcher from './ProfileSwitcher.jsx';
import { isHttpUrl } from '../lib/lb.js';

export default function AddressBar({
  tab,
  bookmarked,
  detectedCount,
  activeDownloadCount,
  onNavigate,
  onBack,
  onForward,
  onReload,
  onHome,
  onToggleBookmark,
  onToggleWhitelist,
  onOpenDownloads,
  onOpenDownloadsPage,
  onOpenReader,
  onToggleSidePanel,
  sidePanelOpen,
  onNewTab,
  onNewWindow,
  onNewPrivateWindow,
  onOpenBookmarks,
  onOpenHistory,
  onOpenExtensions,
  onOpenSettings,
  // v0.3.0: private mode, search bar, Seed indicator, profiles.
  isPrivate,
  searchInputRef,
  searchEngineLabel,
  onSearch,
  suspendedCount,
  totalTabs,
  memoryMB,
  onSleepNow,
  profiles,
  activeProfileId,
  onSwitchProfile,
  onManageProfiles,
}) {
  const [input, setInput] = useState(tab ? tab.url : '');
  const [focused, setFocused] = useState(false);
  const inputRef = useRef(null);

  // Keep the input in sync with the active tab while the user is not editing.
  useEffect(() => {
    if (!focused) setInput(tab ? tab.url : '');
  }, [tab ? tab.id : null, tab ? tab.url : null, focused]);

  const commit = () => {
    onNavigate(input);
    if (inputRef.current) inputRef.current.blur();
  };

  const navBtn =
    'flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-200 disabled:opacity-30 disabled:hover:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-800';

  return (
    <div className="flex shrink-0 flex-col">
      <div
        className={
          'flex items-center gap-1 border-b px-2 py-1.5 ' +
          (isPrivate
            ? 'border-violet-300 bg-violet-50 dark:border-violet-900 dark:bg-violet-950'
            : 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950')
        }
      >
      <button
        type="button"
        aria-label="Toggle side panel"
        title="Side panel (bookmarks, history, downloads, settings)"
        onClick={onToggleSidePanel}
        className={navBtn + (sidePanelOpen ? ' bg-zinc-200 dark:bg-zinc-800' : '')}
      >
        ☰
      </button>
      <button type="button" aria-label="Go back" title="Back" onClick={onBack} disabled={!tab || !tab.canGoBack} className={navBtn}>
        ←
      </button>
      <button type="button" aria-label="Go forward" title="Forward" onClick={onForward} disabled={!tab || !tab.canGoForward} className={navBtn}>
        →
      </button>
      <button type="button" aria-label="Reload" title="Reload" onClick={onReload} disabled={!tab} className={navBtn}>
        {tab && tab.loading ? '✕' : '↻'}
      </button>
      <button type="button" aria-label="Home" title="Home" onClick={onHome} disabled={!tab} className={navBtn}>
        ⌂
      </button>

      {isPrivate && (
        <span
          title="Private window — history and cookies are not saved, and this window closes without a trace."
          className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-violet-600 px-2.5 text-xs font-semibold text-white"
        >
          🕶 Private
        </span>
      )}

      <div className="flex min-w-0 flex-1 items-center gap-1 rounded-full border border-zinc-300 bg-zinc-100 px-2 dark:border-zinc-700 dark:bg-zinc-900">
        <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400" title={tab ? tab.url : ''}>
          {tab && isHttpUrl(tab.url) ? (tab.url.startsWith('https://') ? '🔒' : '⚠') : '🌐'}
        </span>
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onFocus={(e) => {
            setFocused(true);
            e.target.select();
          }}
          onBlur={() => {
            setFocused(false);
            setInput(tab ? tab.url : '');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              setInput(tab ? tab.url : '');
              if (inputRef.current) inputRef.current.blur();
            }
          }}
          placeholder="Search or enter a URL"
          aria-label="Address bar"
          spellCheck={false}
          autoComplete="off"
          className="h-8 min-w-0 flex-1 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
        />
        {tab && tab.loading && (
          <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-zinc-400 border-t-transparent dark:border-zinc-500 dark:border-t-transparent" />
        )}
        <button
          type="button"
          aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark this page'}
          title={bookmarked ? 'Remove bookmark' : 'Bookmark this page'}
          onClick={onToggleBookmark}
          disabled={!tab || !isHttpUrl(tab.url)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-base leading-none hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800"
        >
          {bookmarked ? '★' : '☆'}
        </button>
      </div>

      <ShieldButton
        count={tab ? tab.blockedCount || 0 : 0}
        whitelisted={tab ? !!tab.whitelisted : false}
        onToggleWhitelist={onToggleWhitelist}
      />

      <button
        type="button"
        aria-label="Reader view"
        title="Reader view"
        onClick={onOpenReader}
        disabled={!tab || !isHttpUrl(tab.url)}
        className={navBtn + ' text-base'}
      >
        📖
      </button>
      <button
        type="button"
        aria-label="Downloads"
        title={
          activeDownloadCount > 0
            ? `${activeDownloadCount} download${activeDownloadCount === 1 ? '' : 's'} in progress — click to see videos on this page`
            : detectedCount > 0
              ? `${detectedCount} video${detectedCount === 1 ? '' : 's'} detected on this page — click to download`
              : 'Downloads — click to see videos detected on this page'
        }
        onClick={onOpenDownloads}
        className={navBtn + ' relative text-base'}
      >
        ⬇
        {(detectedCount > 0 || activeDownloadCount > 0) && (
          <span
            className={`absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none text-white ${
              activeDownloadCount > 0 ? 'bg-amber-500' : 'bg-emerald-600'
            }`}
          >
            {activeDownloadCount > 0 ? activeDownloadCount : detectedCount}
          </span>
        )}
      </button>

      <HamburgerMenu
        onNewTab={onNewTab}
        onNewWindow={onNewWindow}
        onNewPrivateWindow={onNewPrivateWindow}
        onOpenBookmarks={onOpenBookmarks}
        onOpenHistory={onOpenHistory}
        onOpenDownloads={onOpenDownloadsPage || onOpenDownloads}
        onOpenExtensions={onOpenExtensions}
        onOpenSettings={onOpenSettings}
      />
      </div>

      {/* Second toolbar row (v0.3.0, always visible): search bar + Seed
          indicator + profile switcher. Private windows hide the profile
          switcher — a private window has no profile. */}
      <div
        className={
          'flex items-center gap-2 border-b px-2 py-1.5 ' +
          (isPrivate
            ? 'border-violet-300 bg-violet-50 dark:border-violet-900 dark:bg-violet-950'
            : 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950')
        }
      >
        <SearchBar
          inputRef={searchInputRef}
          engineLabel={searchEngineLabel}
          onSearch={onSearch}
        />
        <SeedIndicator
          suspendedCount={suspendedCount || 0}
          totalTabs={totalTabs || 0}
          memoryMB={memoryMB}
          onSleepNow={onSleepNow}
        />
        {!isPrivate && (
          <ProfileSwitcher
            profiles={profiles}
            activeId={activeProfileId}
            onSwitch={onSwitchProfile}
            onManage={onManageProfiles}
          />
        )}
      </div>
    </div>
  );
}
