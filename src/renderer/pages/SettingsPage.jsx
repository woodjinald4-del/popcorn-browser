import React, { useEffect, useRef, useState } from 'react';
import ExtensionManager from '../components/ExtensionManager.jsx';
import PasswordManager from '../components/PasswordManager.jsx';
import { listSearchEngines } from '../lib/lb.js';

function Section({ title, children }) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="mb-3 text-base font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }) {
  return (
    <label className="flex items-center justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm text-zinc-800 dark:text-zinc-200">{label}</span>
        {hint && <span className="block text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>}
      </span>
      <span className="shrink-0">{children}</span>
    </label>
  );
}

function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={
        'relative h-6 w-11 shrink-0 rounded-full transition-colors ' +
        (checked ? 'bg-emerald-600' : 'bg-zinc-300 dark:bg-zinc-700')
      }
    >
      <span
        className={
          'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ' +
          (checked ? 'left-[22px]' : 'left-0.5')
        }
      />
    </button>
  );
}

const inputCls =
  'h-9 rounded-md border border-zinc-300 bg-white px-2 text-sm text-zinc-900 outline-none focus:border-amber-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100';
const selectCls = inputCls;

export default function SettingsPage({
  settings,
  onChange,
  extensions,
  refusedExtensions,
  onToggleExtension,
  onRemoveExtension,
  onLoadUnpacked,
  onOpenExtensionsFolder,
  onClearHistory,
  onClearDownloads,
  // Default-browser state, owned by App (lb.app in the main process):
  // { status: 'unknown' | 'checking' | 'default' | 'not-default' | 'error',
  //   message: '' }.
  defaultBrowser,
  onSetDefaultBrowser,
  onRefreshDefaultBrowserStatus,
  // When 'extensions' | 'profiles' | 'passwords', scroll that section into
  // view (used by the hamburger menu and the profile switcher).
  scrollToSection,
  // PopCorn Profiles (v0.3.0).
  profiles,
  activeProfileId,
  onCreateProfile,
  onRenameProfile,
  onSwitchProfile,
  onDeleteProfile,
  // Password vault (v0.3.0).
  vaultEntries,
  vaultBackend,
  onDeleteVaultEntry,
  onRefreshVault,
}) {
  const extensionsRef = useRef(null);
  const profilesRef = useRef(null);
  const passwordsRef = useRef(null);
  const [newProfileName, setNewProfileName] = useState('');
  const [newEngineName, setNewEngineName] = useState('');
  const [newEngineUrl, setNewEngineUrl] = useState('');

  useEffect(() => {
    if (scrollToSection === 'extensions' && extensionsRef.current) {
      extensionsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (scrollToSection === 'profiles' && profilesRef.current) {
      profilesRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (scrollToSection === 'passwords' && passwordsRef.current) {
      passwordsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [scrollToSection]);

  const engineOptions = listSearchEngines(settings);
  const customEngines = Array.isArray(settings.customSearchEngines)
    ? settings.customSearchEngines
    : [];

  const addCustomEngine = () => {
    const name = newEngineName.trim();
    const url = newEngineUrl.trim();
    if (!name || !url || !url.includes('%s')) return;
    const id = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || `custom-${Date.now().toString(36)}`;
    if (customEngines.some((e) => e.id === id)) return;
    onChange({
      customSearchEngines: [...customEngines, { id, name, url }],
      searchEngine: `custom:${id}`,
    });
    setNewEngineName('');
    setNewEngineUrl('');
  };

  // Re-check the real status every time the Settings page opens.
  useEffect(() => {
    if (typeof onRefreshDefaultBrowserStatus === 'function') onRefreshDefaultBrowserStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dbStatus = (defaultBrowser && defaultBrowser.status) || 'unknown';
  const dbMessage = (defaultBrowser && defaultBrowser.message) || '';
  const dbStatusText =
    dbStatus === 'default'
      ? 'PopCorn Browser is your default browser'
      : dbStatus === 'not-default'
        ? 'PopCorn Browser is not your default browser'
        : dbStatus === 'checking'
          ? 'Checking…'
          : dbStatus === 'error'
            ? 'Could not check the default browser status'
            : 'Default browser status unknown';

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-zinc-950">
      <div className="border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">Settings</h1>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        <Section title="General">
          <Row label="Home page" hint="Page opened in new tabs and by the Home button.">
            <input
              type="url"
              value={settings.homePage}
              onChange={(e) => onChange({ homePage: e.target.value })}
              className={inputCls + ' w-72'}
              aria-label="Home page"
            />
          </Row>
          <Row
            label="Search engine"
            hint="Used by the search bar (Ctrl+K) and when the address bar input is not a URL."
          >
            <select
              value={settings.searchEngine}
              onChange={(e) => onChange({ searchEngine: e.target.value })}
              className={selectCls}
              aria-label="Search engine"
            >
              {engineOptions.map((engine) => (
                <option key={engine.id} value={engine.id}>
                  {engine.label}
                </option>
              ))}
            </select>
          </Row>
          <div className="flex flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950">
            <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
              Custom search engine
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              Add your own engine: a name and a search URL with %s where the
              query goes (e.g. https://search.example.com/?q=%s).
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newEngineName}
                onChange={(e) => setNewEngineName(e.target.value)}
                placeholder="Name"
                aria-label="Custom search engine name"
                className={inputCls + ' w-32'}
              />
              <input
                type="text"
                value={newEngineUrl}
                onChange={(e) => setNewEngineUrl(e.target.value)}
                placeholder="https://…?q=%s"
                aria-label="Custom search engine URL with %s"
                className={inputCls + ' w-72 flex-1'}
              />
              <button
                type="button"
                onClick={addCustomEngine}
                disabled={!newEngineName.trim() || !newEngineUrl.includes('%s')}
                className="h-9 rounded-md bg-amber-500 px-3 text-sm font-medium text-white hover:bg-amber-600 disabled:opacity-50"
              >
                Add
              </button>
            </span>
            {customEngines.length > 0 && (
              <ul className="flex flex-col gap-1">
                {customEngines.map((engine) => (
                  <li
                    key={engine.id}
                    className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {engine.name} — {engine.url}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = customEngines.filter((e) => e.id !== engine.id);
                        const patch = { customSearchEngines: next };
                        if (settings.searchEngine === `custom:${engine.id}`) {
                          patch.searchEngine = 'duckduckgo';
                        }
                        onChange(patch);
                      }}
                      className="shrink-0 rounded-md px-2 py-1 text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Row
            label="Default browser"
            hint="Make PopCorn Browser the browser that opens links from other apps."
          >
            <span className="flex flex-col items-end gap-1">
              <button
                type="button"
                onClick={onSetDefaultBrowser}
                disabled={dbStatus === 'default' || dbStatus === 'checking'}
                className="h-9 rounded-md bg-amber-500 px-3 text-sm font-medium text-white hover:bg-amber-600 disabled:cursor-default disabled:opacity-50"
              >
                Make PopCorn Browser your default browser
              </button>
              <span
                className={
                  'text-xs ' +
                  (dbStatus === 'default'
                    ? 'font-medium text-emerald-600 dark:text-emerald-400'
                    : 'text-zinc-500 dark:text-zinc-400')
                }
              >
                {dbStatusText}
              </span>
            </span>
          </Row>
          {dbMessage && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{dbMessage}</p>
          )}
          <Row
            label="Suspend inactive tabs"
            hint="Discard an inactive tab's webview after this many minutes (0 = never). The tab keeps its URL, title and favicon and reloads when you switch back."
          >
            <span className="flex items-center gap-1 text-sm text-zinc-600 dark:text-zinc-300">
              <input
                type="number"
                min={0}
                max={120}
                value={settings.suspendInactiveTabsMinutes}
                onChange={(e) =>
                  onChange({
                    suspendInactiveTabsMinutes: Math.max(0, parseInt(e.target.value, 10) || 0),
                  })
                }
                className={inputCls + ' w-20 text-right'}
                aria-label="Suspend inactive tabs after minutes"
              />
              min
            </span>
          </Row>
        </Section>

        <Section title="Adblock">
          <Row label="Block ads and trackers" hint="Uses the filter engine wired by the adblock module. No adblocker blocks 100% of ads.">
            <Toggle
              checked={settings.adblockEnabled}
              onChange={(v) => onChange({ adblockEnabled: v })}
              label="Block ads and trackers"
            />
          </Row>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Per-site exceptions are managed with the shield button in the address bar.
          </p>
        </Section>

        <Section title="Downloader">
          <Row label="Default video quality" hint="Used when a detected video is downloaded without choosing a quality.">
            <select
              value={settings.defaultQuality}
              onChange={(e) => onChange({ defaultQuality: e.target.value })}
              className={selectCls}
              aria-label="Default video quality"
            >
              {['best', '1080p', '720p', '480p', '360p', '144p'].map((q) => (
                <option key={q} value={q}>
                  {q === 'best' ? 'Best available' : q}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Default format" hint="Container / audio format for downloads.">
            <select
              value={settings.defaultFormat}
              onChange={(e) => onChange({ defaultFormat: e.target.value })}
              className={selectCls}
              aria-label="Default format"
            >
              <option value="mp4">MP4 (video)</option>
              <option value="webm">WebM (video)</option>
              <option value="mp3">MP3 (audio only)</option>
            </select>
          </Row>
          <Row label="Download folder" hint="Leave empty to use the OS default Downloads folder.">
            <input
              type="text"
              value={settings.downloadDir}
              onChange={(e) => onChange({ downloadDir: e.target.value })}
              placeholder="OS default Downloads folder"
              className={inputCls + ' w-72'}
              aria-label="Download folder"
            />
          </Row>
          <Row label="Simultaneous downloads" hint="How many downloads run at the same time (2–3).">
            <select
              value={settings.maxConcurrentDownloads || 2}
              onChange={(e) =>
                onChange({ maxConcurrentDownloads: Math.min(3, Math.max(2, parseInt(e.target.value, 10) || 2)) })
              }
              className={selectCls}
              aria-label="Simultaneous downloads"
            >
              <option value={2}>2 at a time</option>
              <option value={3}>3 at a time</option>
            </select>
          </Row>
        </Section>

        <div ref={extensionsRef}>
          <Section title="Extensions">
            <ExtensionManager
              extensions={extensions || []}
              refused={refusedExtensions || []}
              onToggle={onToggleExtension}
              onRemove={onRemoveExtension}
              onLoadUnpacked={onLoadUnpacked}
              onOpenFolder={onOpenExtensionsFolder}
            />
          </Section>
        </div>

        <div ref={profilesRef}>
          <Section title="Profiles">
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Each profile is a separate set of accounts: its own session,
              cookies, storage and password vault. Switch profiles from the
              toolbar — a signed-in account stays signed in, because the
              profile&apos;s data is stored permanently and survives closing
              the app, restarting it, and updating it. Deleting a profile
              erases its cookies, storage and saved passwords.
            </p>
            <ul className="flex flex-col gap-2">
              {(Array.isArray(profiles) ? profiles : []).map((profile) => (
                <li
                  key={profile.id}
                  className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
                >
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: profile.color || '#F59E0B' }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {profile.name}
                    </span>
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                      {profile.id === 'default'
                        ? 'Default profile'
                        : `Session persist:profile-${profile.id}`}
                      {profile.id === activeProfileId ? ' · Active' : ''}
                    </span>
                  </span>
                  {profile.id !== activeProfileId && (
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof onSwitchProfile === 'function') onSwitchProfile(profile.id);
                      }}
                      className="shrink-0 rounded-full border border-zinc-300 px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      Switch
                    </button>
                  )}
                  {profile.id !== 'default' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof onDeleteProfile === 'function') onDeleteProfile(profile.id);
                      }}
                      className="shrink-0 rounded-full px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
                    >
                      Delete
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <span className="flex items-center gap-2">
              <input
                type="text"
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newProfileName.trim()) {
                    if (typeof onCreateProfile === 'function') onCreateProfile(newProfileName.trim());
                    setNewProfileName('');
                  }
                }}
                placeholder="New profile name (e.g. Work)"
                aria-label="New profile name"
                className={inputCls + ' w-64 flex-1'}
              />
              <button
                type="button"
                disabled={!newProfileName.trim()}
                onClick={() => {
                  if (typeof onCreateProfile === 'function') onCreateProfile(newProfileName.trim());
                  setNewProfileName('');
                }}
                className="h-9 shrink-0 rounded-md bg-amber-500 px-3 text-sm font-medium text-white hover:bg-amber-600 disabled:opacity-50"
              >
                Create profile
              </button>
            </span>
          </Section>
        </div>

        <div ref={passwordsRef}>
          <Section title="Passwords">
            <PasswordManager
              entries={vaultEntries || []}
              backend={vaultBackend}
              onDelete={onDeleteVaultEntry}
              onRefresh={onRefreshVault}
            />
          </Section>
        </div>

        <Section title="Privacy">
          <Row label="Clear browsing history" hint="Removes all stored history entries.">
            <button
              type="button"
              onClick={onClearHistory}
              className="h-9 rounded-md bg-red-600 px-3 text-sm font-medium text-white hover:bg-red-700"
            >
              Clear history
            </button>
          </Row>
          <Row label="Clear download history" hint="Removes the stored download job list (files on disk are kept).">
            <button
              type="button"
              onClick={onClearDownloads}
              className="h-9 rounded-md bg-red-600 px-3 text-sm font-medium text-white hover:bg-red-700"
            >
              Clear downloads
            </button>
          </Row>
        </Section>

        <Section title="Appearance">
          <Row label="Dark mode" hint="Dark theme for the whole browser UI.">
            <Toggle
              checked={settings.darkMode}
              onChange={(v) => onChange({ darkMode: v })}
              label="Dark mode"
            />
          </Row>
          <Row label="Reader font size" hint="Base font size used by Reader view.">
            <span className="flex items-center gap-1 text-sm text-zinc-600 dark:text-zinc-300">
              <input
                type="number"
                min={12}
                max={32}
                value={settings.readerFontSize}
                onChange={(e) =>
                  onChange({
                    readerFontSize: Math.min(32, Math.max(12, parseInt(e.target.value, 10) || 18)),
                  })
                }
                className={inputCls + ' w-20 text-right'}
                aria-label="Reader font size"
              />
              px
            </span>
          </Row>
          <Row label="Reader theme" hint="Colour theme used by Reader view.">
            <select
              value={settings.readerTheme}
              onChange={(e) => onChange({ readerTheme: e.target.value })}
              className={selectCls}
              aria-label="Reader theme"
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
              <option value="sepia">Sepia</option>
            </select>
          </Row>
        </Section>
      </div>
    </div>
  );
}
