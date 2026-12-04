import React, { useCallback, useEffect, useRef, useState } from 'react';
import TabBar from './components/TabBar.jsx';
import AddressBar from './components/AddressBar.jsx';
import BookmarksBar from './components/BookmarksBar.jsx';
import SidePanel from './components/SidePanel.jsx';
import WebviewTab from './components/WebviewTab.jsx';
import DownloadDialog from './components/DownloadDialog.jsx';
import DetectedMediaPanel from './components/DetectedMediaPanel.jsx';
import ReaderView from './components/ReaderView.jsx';
import FindBar from './components/FindBar.jsx';
import PasswordSaveBar from './components/PasswordSaveBar.jsx';
import HistoryPage from './pages/HistoryPage.jsx';
import DownloadsPage from './pages/DownloadsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import {
  DEFAULT_SETTINGS,
  extensionOf,
  getLb,
  hostOf,
  isHttpUrl,
  newId,
  partitionForProfile,
  qualityToFormatId,
  resolveInput,
  resolveSearchEngine,
} from './lib/lb.js';

const HISTORY_CAP = 1000;

export default function App() {
  // Private window (v0.3.0): this renderer was loaded with ?private=1 by
  // main.js. Private windows share one in-memory partition, keep no
  // history, and never touch the password vault.
  const isPrivate =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('private') === '1';

  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [tabs, setTabs] = useState([]);
  const [activeTabId, setActiveTabId] = useState(null);
  // PopCorn Profiles (v0.3.0): { list: [{id, name, color}], activeId }.
  const [profiles, setProfiles] = useState(DEFAULT_SETTINGS.profiles);
  const [activeProfileId, setActiveProfileId] = useState('default');
  // Mirrors activeProfileId for callbacks defined before/after it changes.
  // Declared here (not in the tab-helpers section) because refreshVault,
  // defined before those helpers, reads it — a later declaration would be
  // a TDZ ReferenceError at render (dep arrays are evaluated in order).
  const activeProfileIdRef = useRef(activeProfileId);
  activeProfileIdRef.current = activeProfileId;
  // PopCorn extensions: refused folders (Chrome manifests etc.) shown in
  // Settings alongside the installed list.
  const [refusedExtensions, setRefusedExtensions] = useState([]);
  // Password vault (v0.3.0): entries for the active profile + backend.
  const [vaultEntries, setVaultEntries] = useState([]);
  const [vaultBackend, setVaultBackend] = useState(null);
  // "Save password?" prompt: { origin, username, password } | null. The
  // password lives only here until the user confirms the save.
  const [passwordPrompt, setPasswordPrompt] = useState(null);
  // Find in page (Ctrl+F): { open, query, result }.
  const [findState, setFindState] = useState({ open: false, query: '', result: null });
  // Seed indicator: live process memory (MB) from the main process.
  const [memoryMB, setMemoryMB] = useState(null);
  const searchInputRef = useRef(null);
  const [bookmarks, setBookmarks] = useState([]);
  const [history, setHistory] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [extensions, setExtensions] = useState([]);
  const [view, setView] = useState('browser'); // browser | history | downloads | settings
  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const [videoDialog, setVideoDialog] = useState(null);
  const [downloadLink, setDownloadLink] = useState(null);
  // Detected media per tab (IDM-style grabber): { tabId: [media, ...] },
  // cleared on navigation. Media come from the webview preload
  // ('video-detected') and from main's network observer
  // ('lb:dl-media-detected', mapped webContentsId -> tab id).
  const [detectedByTab, setDetectedByTab] = useState({});
  const [detectedPanelOpen, setDetectedPanelOpen] = useState(false);
  const [readerArticle, setReaderArticle] = useState(null);
  const [toast, setToast] = useState(null);
  // Set once the stored settings have been read: the first-run
  // default-browser banner must not flash on every launch while the async
  // settings load is still in flight (defaults say "not answered").
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  // Settings section to scroll to on open ('extensions' from the menu).
  const [settingsScrollTarget, setSettingsScrollTarget] = useState(null);
  // Default-browser status, checked live in the main process:
  // status: unknown | checking | default | not-default | error.
  const [defaultBrowser, setDefaultBrowser] = useState({ status: 'unknown', message: '' });

  const webviewsRef = useRef({});
  const lastActiveRef = useRef({});
  const toastTimerRef = useRef(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const jobsRef = useRef(jobs);
  // Set once the initial download-history load has finished; the persist
  // effect must not run before that (see "persist jobs" below).
  const jobsHydratedRef = useRef(false);
  jobsRef.current = jobs;

  const showToast = useCallback((message) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  // Tabs belong to profiles: the tab strip shows only the active
  // profile's tabs. Other profiles' tabs stay in state (their webviews
  // unmount, like suspended tabs) and come back when you switch back.
  const visibleTabs = isPrivate
    ? tabs
    : tabs.filter((t) => (t.profileId || 'default') === activeProfileId);
  const suspendedCount = visibleTabs.filter((t) => t.suspended).length;

  const activeTab = tabs.find((t) => t.id === activeTabId) || null;
  const activeDetected = activeTabId ? detectedByTab[activeTabId] || [] : [];
  const activeDownloadCount = jobs.filter(
    (j) => j.status === 'downloading' || j.status === 'queued' || j.status === 'paused',
  ).length;

  // ---------- persistence helpers (all through window.lb, never direct fs) ----------
  const storeSet = useCallback((key, value) => {
    const lb = getLb();
    if (lb && lb.store && lb.store.set) {
      Promise.resolve(lb.store.set(key, value)).catch(() => {});
    }
  }, []);

  const updateSettings = useCallback(
    (patch) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        const lb = getLb();
        if (lb && lb.settings && lb.settings.set) {
          Promise.resolve(lb.settings.set(patch)).catch(() => {});
        }
        return next;
      });
    },
    [],
  );

  // ---------- initial load ----------
  useEffect(() => {
    const lb = getLb();
    const home = DEFAULT_SETTINGS.homePage;
    // The first tab must start activated, otherwise its webview never
    // mounts (App only renders WebviewTab for activated tabs) and the
    // startup screen stays black until the user clicks the tab.
    // It is created AFTER the saved active profile is known: a webview's
    // partition is fixed at mount, so creating the tab first as 'default'
    // and remapping it later (the old code) left a relaunched Work-profile
    // tab stuck on persist:main with the Default cookie jar — the Work
    // session looked lost after restart (found by the restart test).
    const makeFirstTab = (profileId) => {
      const firstTab = {
        id: newId('tab'),
        url: home,
        title: 'New Tab',
        favicon: '',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        blockedCount: 0,
        whitelisted: false,
        activated: true,
        suspended: false,
        profileId,
      };
      setTabs([firstTab]);
      setActiveTabId(firstTab.id);
      lastActiveRef.current[firstTab.id] = Date.now();
    };

    if (!lb) {
      makeFirstTab(isPrivate ? 'private' : 'default');
      setSettingsLoaded(true);
      return;
    }
    (async () => {
      let activePid = 'default';
      try {
        if (lb.settings && lb.settings.get) {
          const saved = await lb.settings.get();
          if (saved && typeof saved === 'object') {
            setSettings((prev) => ({ ...prev, ...saved }));
            if (Array.isArray(saved.profiles) && saved.profiles.length > 0) {
              setProfiles(saved.profiles);
            }
            if (typeof saved.activeProfileId === 'string' && saved.activeProfileId) {
              activePid = saved.activeProfileId;
            }
          }
        }
      } catch (e) {}
      // Profiles from the main process (authoritative list, incl. any
      // profile created in another window since settings were saved).
      try {
        if (lb.profiles && typeof lb.profiles.list === 'function') {
          const res = await lb.profiles.list();
          if (res && Array.isArray(res.profiles) && res.profiles.length > 0) {
            setProfiles(res.profiles);
            if (typeof res.activeProfileId === 'string' && res.activeProfileId) {
              activePid = res.activeProfileId;
            }
          }
        }
      } catch (e) {}
      setActiveProfileId(activePid);
      makeFirstTab(isPrivate ? 'private' : activePid);
      setSettingsLoaded(true);
      try {
        if (lb.store && lb.store.get) {
          const [bm, hist, dl] = await Promise.all([
            lb.store.get('bookmarks').catch(() => []),
            lb.store.get('history').catch(() => []),
            lb.store.get('downloads').catch(() => []),
          ]);
          if (Array.isArray(bm)) setBookmarks(bm);
          if (Array.isArray(hist)) setHistory(hist);
          if (Array.isArray(dl)) setJobs(dl);
        }
      } catch (e) {}
      try {
        if (lb.dl && lb.dl.list) {
          const listed = await lb.dl.list();
          if (Array.isArray(listed) && listed.length > 0) {
            // Merge live jobs over the restored ones (by id) instead of
            // replacing: the manager keeps only in-memory jobs, so after a
            // restart lb.dl.list() is [] and a blind setJobs(listed) would
            // wipe the restored download history from state.
            setJobs((prev) => {
              const byId = new Map(prev.map((j) => [j.id, j]));
              for (const live of listed) byId.set(live.id, live);
              return [...byId.values()];
            });
          }
        }
      } catch (e) {}
      jobsHydratedRef.current = true;
      refreshExtensions();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- dark mode ----------
  useEffect(() => {
    document.documentElement.classList.toggle('dark', !!settings.darkMode);
  }, [settings.darkMode]);

  // ---------- persist jobs ----------
  // Guarded by jobsHydratedRef: on mount, jobs is [] while the stored
  // downloads are still being read asynchronously. Persisting [] first
  // would overwrite (and permanently erase) the stored download history.
  useEffect(() => {
    if (!jobsHydratedRef.current) return;
    storeSet('downloads', jobs);
  }, [jobs, storeSet]);

  // ---------- lb:nav events + open-in-tab (main-preload dispatches these) ----------
  // lb.nav.goBack/goForward/reload/goHome dispatch a window 'lb:nav'
  // CustomEvent; the renderer performs the matching webview method.
  // lb.nav.onOpenInTab asks the renderer to open a URL in a new tab.
  useEffect(() => {
    const onNav = (e) => {
      const detail = e.detail || {};
      const wv = webviewsRef.current[detail.tabId];
      if (!wv) return;
      try {
        if (detail.action === 'goBack' && typeof wv.goBack === 'function') wv.goBack();
        else if (detail.action === 'goForward' && typeof wv.goForward === 'function') wv.goForward();
        else if (detail.action === 'reload' && typeof wv.reload === 'function') wv.reload();
        else if (detail.action === 'goHome' && typeof wv.loadURL === 'function') {
          wv.loadURL(settingsRef.current.homePage);
        }
      } catch (err) {}
    };
    window.addEventListener('lb:nav', onNav);
    const lb = getLb();
    let offOpenInTab;
    try {
      if (lb && lb.nav && typeof lb.nav.onOpenInTab === 'function') {
        offOpenInTab = lb.nav.onOpenInTab((url) => {
          if (!url) return;
          const tab = createTab(typeof url === 'string' ? url : url.url);
          selectTab(tab.id);
        });
      }
    } catch (err) {}
    return () => {
      window.removeEventListener('lb:nav', onNav);
      if (typeof offOpenInTab === 'function') offOpenInTab();
    };
    // NOTE: deps intentionally [] — createTab/selectTab are stable
    // useCallbacks (defined below with [] deps) so the first-render
    // instances never change. Listing them here would crash the first
    // render: the effect's dep array is evaluated before those consts
    // are initialised (TDZ: "Cannot access 'createTab' before
    // initialization").
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- profiles-changed broadcast ----------
  // Main broadcasts lb:profiles-changed whenever a profile is created,
  // renamed, switched or deleted — in ANY window. Follow it so the
  // switcher never shows a stale list (a profile created via IPC, or in
  // another window, used to be invisible until restart). State-only:
  // this never calls switchTo — that would re-broadcast and loop.
  useEffect(() => {
    if (isPrivate) return undefined;
    const lb = getLb();
    if (!lb || !lb.profiles || typeof lb.profiles.onChange !== 'function') return undefined;
    const off = lb.profiles.onChange((snapshot) => {
      if (!snapshot || typeof snapshot !== 'object') return;
      if (Array.isArray(snapshot.profiles)) setProfiles(snapshot.profiles);
      const pid = snapshot.activeProfileId;
      if (typeof pid === 'string' && pid && pid !== activeProfileIdRef.current) {
        setActiveProfileId(pid);
        const mine = tabsRef.current.filter((t) => (t.profileId || 'default') === pid);
        if (mine.length > 0) {
          selectTab(mine[mine.length - 1].id);
        } else {
          const tab = createTab(undefined, pid);
          selectTab(tab.id);
        }
        setVaultEntries([]);
        setVaultBackend(null);
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
    // NOTE: deps intentionally [] — createTab/selectTab are stable
    // useCallbacks (see the nav-subscription effect above); listing them
    // would hit the same TDZ crash.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- download progress subscription ----------
  useEffect(() => {
    const lb = getLb();
    if (!lb || !lb.dl || typeof lb.dl.onProgress !== 'function') return undefined;
    let unsubscribe;
    try {
      unsubscribe = lb.dl.onProgress((progress) => {
        if (!progress || !progress.jobId) return;
        setJobs((prev) => {
          const exists = prev.some(
            (job) => job.id === progress.jobId || job.jobId === progress.jobId,
          );
          if (!exists) {
            // Job started outside the UI flow (or the renderer state was
            // reset): add it so the download is tracked and persisted
            // instead of silently dropping its progress events. Details
            // (url, title) fill in on the next refreshJobs() merge.
            return [
              {
                id: progress.jobId,
                url: '',
                title: progress.filename || progress.jobId,
                filename: progress.filename || '',
                status: progress.status || 'downloading',
                percent: progress.percent || 0,
                speed: progress.speed || '',
                eta: progress.eta || '',
                createdAt: Date.now(),
              },
              ...prev,
            ];
          }
          return prev.map((job) =>
            job.id === progress.jobId || job.jobId === progress.jobId
              ? {
                  ...job,
                  percent: progress.percent != null ? progress.percent : job.percent,
                  speed: progress.speed != null ? progress.speed : job.speed,
                  eta: progress.eta != null ? progress.eta : job.eta,
                  status: progress.status || job.status,
                  filename: progress.filename || job.filename,
                }
              : job,
          );
        });
      });
    } catch (e) {}
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // ---------- adblock update subscription ----------
  useEffect(() => {
    const lb = getLb();
    if (!lb || !lb.adblock) return undefined;
    const handler = (update) => {
      if (!update || !update.tabId) return;
      // update.tabId is a webContents id from main; map it back to the
      // renderer's tab id via the live webviews.
      let targetTabId = null;
      Object.entries(webviewsRef.current).forEach(([tid, wv]) => {
        try {
          if (wv && typeof wv.getWebContentsId === 'function' && wv.getWebContentsId() === update.tabId) {
            targetTabId = tid;
          }
        } catch (_) {
          // ignore
        }
      });
      if (!targetTabId) return;
      setTabs((prev) =>
        prev.map((t) =>
          t.id === targetTabId
            ? { ...t, blockedCount: update.blocked != null ? update.blocked : t.blockedCount }
            : t,
        ),
      );
    };
    let off;
    try {
      if (typeof lb.adblock.onUpdate === 'function') off = lb.adblock.onUpdate(handler);
    } catch (e) {}
    const winHandler = (e) => handler(e.detail);
    window.addEventListener('lb:adblock-update', winHandler);
    return () => {
      if (typeof off === 'function') off();
      window.removeEventListener('lb:adblock-update', winHandler);
    };
  }, []);

  // ---------- network-detected media subscription ----------
  // Main's observe-only webRequest watcher pushes media URLs it sees on
  // the tab session; map the guest webContents id back to the renderer's
  // tab id (same mapping as the adblock handler above) and add the item
  // to that tab's detected-media list.
  useEffect(() => {
    const lb = getLb();
    if (!lb || !lb.dl || typeof lb.dl.onMediaDetected !== 'function') return undefined;
    let off;
    try {
      off = lb.dl.onMediaDetected((payload) => {
        if (!payload || !payload.media || !payload.media.url) return;
        let targetTabId = null;
        Object.entries(webviewsRef.current).forEach(([tid, wv]) => {
          try {
            if (wv && typeof wv.getWebContentsId === 'function' && wv.getWebContentsId() === payload.webContentsId) {
              targetTabId = tid;
            }
          } catch (_) { /* ignore */ }
        });
        if (!targetTabId) return;
        addDetectedMedia(targetTabId, payload.media);
      });
    } catch (e) {}
    return () => {
      if (typeof off === 'function') off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Adblock counts are keyed by the guest webContents id in the main
  // process, so resolve the renderer's tab id to a webContents id first.
  const webContentsIdOfTab = useCallback((tabId) => {
    try {
      const wv = webviewsRef.current[tabId];
      if (wv && typeof wv.getWebContentsId === 'function') {
        const id = wv.getWebContentsId();
        return typeof id === 'number' ? id : null;
      }
    } catch (_) {
      // webview not attached yet
    }
    return null;
  }, []);

  const refreshBlockedCount = useCallback(async (tabId) => {
    const lb = getLb();
    if (!lb || !lb.adblock || typeof lb.adblock.getCount !== 'function') return;
    try {
      const wcId = webContentsIdOfTab(tabId);
      if (!wcId) return;
      const res = await lb.adblock.getCount(wcId);
      const blocked = res && res.blocked != null ? res.blocked : res;
      if (typeof blocked === 'number') {
        setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, blockedCount: blocked } : t)));
      }
    } catch (e) {}
  }, [webContentsIdOfTab]);

  const refreshExtensions = useCallback(async () => {
    const lb = getLb();
    if (!lb || !lb.ext || typeof lb.ext.list !== 'function') return;
    try {
      const res = await lb.ext.list();
      // v0.3.0: { ok, extensions, refused, dir }. Older shapes (a bare
      // array) are still tolerated.
      if (Array.isArray(res)) {
        setExtensions(res);
        setRefusedExtensions([]);
      } else if (res && typeof res === 'object') {
        if (Array.isArray(res.extensions)) setExtensions(res.extensions);
        if (Array.isArray(res.refused)) setRefusedExtensions(res.refused);
        if (res.ok === false && res.error) showToast(res.error);
      }
    } catch (e) {}
  }, [showToast]);

  // ---------- default browser (lb.app, main process) ----------
  // Status is always checked live (app.isDefaultProtocolClient for http +
  // https); nothing here is guessed or cached from an earlier answer.
  // Defined BEFORE the view effect below: the effect's dep array is
  // evaluated during render, so a const declared after it would throw
  // (TDZ: "Cannot access ... before initialization").
  const refreshDefaultBrowserStatus = useCallback(async () => {
    const lb = getLb();
    if (!lb || !lb.app || typeof lb.app.getDefaultBrowserStatus !== 'function') {
      setDefaultBrowser({ status: 'unknown', message: '' });
      return;
    }
    setDefaultBrowser((prev) => ({ ...prev, status: 'checking' }));
    try {
      const res = await lb.app.getDefaultBrowserStatus();
      if (res && res.ok) {
        setDefaultBrowser({ status: res.isDefault ? 'default' : 'not-default', message: '' });
      } else {
        setDefaultBrowser({
          status: 'error',
          message: (res && res.error) || 'Could not check the default browser status.',
        });
      }
    } catch (e) {
      setDefaultBrowser({ status: 'error', message: e.message || 'Could not check the default browser status.' });
    }
  }, []);

  // Ask the main process to register PopCorn Browser as the default handler
  // for http/https and report the REAL result — success, or the failure
  // reason when registration did not take.
  const setAsDefaultBrowser = useCallback(async () => {
    const lb = getLb();
    if (!lb || !lb.app || typeof lb.app.setAsDefaultBrowser !== 'function') {
      showToast('Setting the default browser is not available.');
      return null;
    }
    setDefaultBrowser((prev) => ({ ...prev, status: 'checking' }));
    try {
      const res = await lb.app.setAsDefaultBrowser();
      if (res && res.ok && res.isDefault) {
        setDefaultBrowser({ status: 'default', message: 'PopCorn Browser is now your default browser.' });
        showToast('PopCorn Browser is now your default browser.');
      } else {
        const reason = (res && res.error) || 'PopCorn Browser could not be set as the default browser.';
        setDefaultBrowser({ status: 'not-default', message: reason });
        showToast(reason);
      }
      return res;
    } catch (e) {
      const reason = e.message || 'PopCorn Browser could not be set as the default browser.';
      setDefaultBrowser({ status: 'not-default', message: reason });
      showToast(reason);
      return null;
    }
  }, [showToast]);

  // ---------- password vault ----------
  const refreshVault = useCallback(async () => {
    if (isPrivate) return; // private windows have no vault
    const lb = getLb();
    if (!lb || !lb.vault) return;
    try {
      const [statusRes, listRes] = await Promise.all([
        lb.vault.status(activeProfileIdRef.current).catch(() => null),
        lb.vault.list(activeProfileIdRef.current).catch(() => null),
      ]);
      if (statusRes && statusRes.ok) setVaultBackend(statusRes.backend || statusRes.storedBackend || null);
      if (listRes && listRes.ok && Array.isArray(listRes.entries)) setVaultEntries(listRes.entries);
    } catch (_) {
      // vault UI is best-effort
    }
  }, [isPrivate]);

  const deleteVaultEntry = useCallback(
    async (id) => {
      const lb = getLb();
      if (!lb || !lb.vault) return;
      try {
        await lb.vault.delete(activeProfileIdRef.current, id);
      } catch (_) {
        showToast('Could not delete that password.');
      }
      refreshVault();
    },
    [refreshVault, showToast],
  );

  useEffect(() => {
    if (view === 'settings') {
      refreshExtensions();
      refreshDefaultBrowserStatus();
      refreshVault();
    } else {
      // A stale scroll target would scroll on the next Settings visit.
      setSettingsScrollTarget(null);
    }
  }, [view, refreshExtensions, refreshDefaultBrowserStatus, refreshVault]);

  // ---------- hamburger menu actions ----------
  const openNewWindow = useCallback(async () => {
    const lb = getLb();
    if (!lb || !lb.app || typeof lb.app.newWindow !== 'function') {
      showToast('Opening a new window is not available.');
      return;
    }
    try {
      const res = await lb.app.newWindow();
      if (res && res.ok === false) showToast(`Could not open a new window: ${res.error || 'unknown error'}`);
    } catch (e) {
      showToast('Could not open a new window.');
    }
  }, [showToast]);

  const openBookmarksPanel = useCallback(() => {
    setView('browser');
    setSidePanelOpen(true);
  }, []);

  const openExtensionsSettings = useCallback(() => {
    setSettingsScrollTarget('extensions');
    setView('settings');
  }, []);

  const openNewPrivateWindow = useCallback(async () => {
    const lb = getLb();
    if (!lb || !lb.app || typeof lb.app.newPrivateWindow !== 'function') {
      showToast('Opening a private window is not available.');
      return;
    }
    try {
      const res = await lb.app.newPrivateWindow();
      if (res && res.ok === false) showToast(`Could not open a private window: ${res.error || 'unknown error'}`);
    } catch (e) {
      showToast('Could not open a private window.');
    }
  }, [showToast]);

  const openProfilesSettings = useCallback(() => {
    setSettingsScrollTarget('profiles');
    setView('settings');
  }, []);

  const openSettings = useCallback(() => {
    setSettingsScrollTarget(null);
    setView('settings');
  }, []);

  // ---------- first-run default-browser banner ----------
  // Either answer persists settings.defaultBrowserPromptAnswered = true, so
  // the banner never nags again. Choice: 'set' | 'not-now' | 'dismissed'.
  const answerDefaultBrowserPrompt = useCallback(
    (choice) => {
      updateSettings({ defaultBrowserPromptAnswered: true, defaultBrowserPromptChoice: choice });
    },
    [updateSettings],
  );

  const setAsDefaultFromBanner = useCallback(async () => {
    answerDefaultBrowserPrompt('set');
    await setAsDefaultBrowser();
  }, [answerDefaultBrowserPrompt, setAsDefaultBrowser]);

  // ---------- tab suspension (PopCorn Seed) ----------
  // The check behind the automatic timer AND the Seed indicator's
  // "sleep now" button: any activated, non-active tab idle longer than
  // the configured delay has its webview discarded (suspended). The tab
  // keeps URL/title/favicon and reloads when selected again.
  // `force` (the Seed button) suspends every inactive tab right now,
  // regardless of the delay — that is what "sleep now" means.
  const runSuspensionCheck = useCallback((force) => {
    const minutes = settingsRef.current.suspendInactiveTabsMinutes;
    if (!minutes || minutes <= 0) return;
    const now = Date.now();
    const threshold = force ? 0 : minutes * 60 * 1000;
    const currentActive = activeTabId;
    setTabs((prev) => {
      let changed = false;
      const next = prev.map((t) => {
        if (t.id === currentActive || !t.activated || t.suspended) return t;
        const last = lastActiveRef.current[t.id] || 0;
        if (now - last > threshold) {
          changed = true;
          return { ...t, suspended: true, loading: false };
        }
        return t;
      });
      return changed ? next : prev;
    });
  }, [activeTabId]);

  useEffect(() => {
    const timer = setInterval(runSuspensionCheck, 30000);
    return () => clearInterval(timer);
  }, [runSuspensionCheck]);

  // Live process memory for the Seed indicator (polled, best-effort).
  useEffect(() => {
    const lb = getLb();
    if (!lb || !lb.app || typeof lb.app.getMemoryInfo !== 'function') return undefined;
    let stopped = false;
    const poll = async () => {
      try {
        const res = await lb.app.getMemoryInfo();
        if (!stopped && res && res.ok && typeof res.workingSetMB === 'number') {
          setMemoryMB(res.workingSetMB);
        }
      } catch (_) {
        // memory info is best-effort
      }
    };
    poll();
    const timer = setInterval(poll, 30000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  // ---------- tab helpers ----------
  const updateTab = useCallback((tabId, patch) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, ...patch } : t)));
  }, []);

  // Pure tab factory (no setState) — closeTab needs to build a replacement
  // tab WITHOUT nesting a setTabs call inside another setTabs updater.
  // The old closeTab called createTab() inside the updater, which enqueued
  // a second setTabs while the first was processing and duplicated the tab
  // list ([tab, tab] with the same id, 0 webviews — found by CDP test).
  const makeTab = useCallback((url, profileId) => {
    const tab = {
      id: newId('tab'),
      url: url || settingsRef.current.homePage,
      title: 'New Tab',
      favicon: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      blockedCount: 0,
      whitelisted: false,
      activated: false,
      suspended: false,
      profileId: profileId || activeProfileIdRef.current,
    };
    lastActiveRef.current[tab.id] = Date.now();
    return tab;
  }, []);

  const createTab = useCallback((url, profileId) => {
    const tab = makeTab(url, profileId);
    setTabs((prev) => [...prev, tab]);
    return tab;
  }, [makeTab]);

  const selectTab = useCallback((tabId) => {
    lastActiveRef.current[tabId] = Date.now();
    setActiveTabId(tabId);
    setView('browser');
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, activated: true, suspended: false } : t)),
    );
  }, []);

  const newTab = useCallback(() => {
    const tab = createTab();
    selectTab(tab.id);
  }, [createTab, selectTab]);

  // Pure: every state update is computed from tabsRef.current OUTSIDE any
  // updater (see makeTab note above — no setState inside setTabs).
  const closeTab = useCallback(
    (tabId) => {
      // Drop this tab's detected-media list with the tab.
      try {
        if (typeof clearDetectedMedia === 'function') clearDetectedMedia(tabId);
      } catch (_) { /* best-effort */ }
      const prev = tabsRef.current;
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx === -1) return;
      const next = prev.filter((t) => t.id !== tabId);
      delete lastActiveRef.current[tabId];
      delete webviewsRef.current[tabId];
      if (tabId === activeTabId) {
        if (next.length === 0) {
          const tab = { ...makeTab(), activated: true };
          setActiveTabId(tab.id);
          setTabs([tab]);
          return;
        }
        const neighbour = next[Math.min(idx, next.length - 1)];
        setActiveTabId(neighbour.id);
        lastActiveRef.current[neighbour.id] = Date.now();
        setTabs(
          next.map((t) =>
            t.id === neighbour.id ? { ...t, activated: true, suspended: false } : t,
          ),
        );
        return;
      }
      setTabs(next);
    },
    [activeTabId, makeTab],
  );

  // The preload reports a submitted login form. If the vault already has
  // this origin + username, offer nothing (it is already saved); if it
  // has the origin with a different username, still offer the save; if
  // it has nothing for the origin, offer the save.
  const handleLoginDetected = useCallback(
    async (tabId, creds) => {
      if (isPrivate || !creds || !creds.origin || !creds.password) return;
      const lb = getLb();
      if (!lb || !lb.vault) return;
      try {
        const res = await lb.vault.getForOrigin(activeProfileIdRef.current, creds.origin);
        const existing = res && res.ok ? res.entry : null;
        if (existing && existing.username === creds.username && existing.password === creds.password) {
          return; // already saved, identical
        }
      } catch (_) {
        // fall through to offering the save
      }
      setPasswordPrompt({
        origin: creds.origin,
        username: creds.username || '',
        password: creds.password,
      });
    },
    [isPrivate],
  );

  const savePasswordPrompt = useCallback(async () => {
    const entry = passwordPrompt;
    setPasswordPrompt(null);
    if (!entry) return;
    const lb = getLb();
    if (!lb || !lb.vault) return;
    try {
      const res = await lb.vault.save(activeProfileIdRef.current, entry);
      if (res && res.ok) {
        showToast(`Password saved for ${entry.origin}.`);
        refreshVault();
      } else {
        showToast(`Could not save the password: ${(res && res.error) || 'unknown error'}`);
      }
    } catch (e) {
      showToast('Could not save the password.');
    }
  }, [passwordPrompt, refreshVault, showToast]);

  // The preload reports a page showing a password field: offer autofill
  // from the vault (exact-origin match only). The password travels to the
  // preload via webview.send, never through page JavaScript.
  const handleLoginFormFound = useCallback(
    async (tabId, info) => {
      if (isPrivate || !info || !info.origin) return;
      const lb = getLb();
      if (!lb || !lb.vault) return;
      try {
        const res = await lb.vault.getForOrigin(activeProfileIdRef.current, info.origin);
        const entry = res && res.ok ? res.entry : null;
        if (!entry || !entry.password) return;
        const wv = webviewsRef.current[tabId];
        if (wv && typeof wv.send === 'function') {
          wv.send('popcorn-autofill', { username: entry.username || '', password: entry.password });
          showToast(`Password filled for ${info.origin}.`);
        }
      } catch (_) {
        // autofill is best-effort
      }
    },
    [isPrivate, showToast],
  );

  // ---------- window.popcorn API (PopCorn extensions) ----------
  // A content script called window.popcorn.storage.* / tabs.create; the
  // preload forwarded it here. Forward to main with the webview's
  // webContents id so the answer comes back to the exact tab that asked.
  const handlePopcornApi = useCallback((tabId, payload) => {
    const lb = getLb();
    const wv = webviewsRef.current[tabId];
    if (!lb || !lb.popcornApi || typeof lb.popcornApi.call !== 'function' || !wv) return;
    let wcId = null;
    try {
      wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : null;
    } catch (_) {
      wcId = null;
    }
    lb.popcornApi.call({ webContentsId: wcId, ...(payload || {}) }).catch(() => {});
  }, []);

  // Main answers a popcorn API call: route it to the webview that asked.
  useEffect(() => {
    const lb = getLb();
    if (!lb || !lb.popcornApi || typeof lb.popcornApi.onResponse !== 'function') return undefined;
    let off;
    try {
      off = lb.popcornApi.onResponse((payload) => {
        if (!payload || !payload.webContentsId) return;
        const entry = Object.entries(webviewsRef.current).find(([, wv]) => {
          try {
            return wv && typeof wv.getWebContentsId === 'function' && wv.getWebContentsId() === payload.webContentsId;
          } catch (_) {
            return false;
          }
        });
        if (!entry) return;
        const wv = entry[1];
        if (wv && typeof wv.send === 'function') {
          try {
            wv.send('popcorn-api-response', payload);
          } catch (_) {
            // webview gone
          }
        }
      });
    } catch (_) {
      // best-effort
    }
    return () => {
      if (typeof off === 'function') off();
    };
  }, []);

  // ---------- find in page (Ctrl+F) ----------
  const openFind = useCallback(() => {
    setFindState((prev) => ({ ...prev, open: true }));
  }, []);

  const closeFind = useCallback(() => {
    const wv = webviewsRef.current[activeTabId];
    if (wv && typeof wv.stopFindInPage === 'function') {
      try {
        wv.stopFindInPage('clearSelection');
      } catch (_) {
        // ignore
      }
    }
    setFindState({ open: false, query: '', result: null });
  }, [activeTabId]);

  const runFind = useCallback(
    (text, findNext, forward) => {
      const wv = webviewsRef.current[activeTabId];
      if (!wv || typeof wv.findInPage !== 'function') return;
      if (!text) {
        setFindState((prev) => ({ ...prev, result: null }));
        return;
      }
      try {
        wv.findInPage(text, { findNext: !!findNext, forward: forward !== false });
      } catch (_) {
        // ignore
      }
    },
    [activeTabId],
  );

  const onFindQueryChange = useCallback(
    (text) => {
      setFindState((prev) => ({ ...prev, query: text }));
      runFind(text, false, true);
    },
    [runFind],
  );

  const onFindNext = useCallback(() => {
    runFind(findState.query, true, true);
  }, [findState.query, runFind]);

  const onFindPrev = useCallback(() => {
    runFind(findState.query, true, false);
  }, [findState.query, runFind]);

  const handleFoundInPage = useCallback((tabId, result) => {
    if (tabId !== activeTabId) return;
    setFindState((prev) => ({ ...prev, result }));
  }, [activeTabId]);

  // ---------- PopCorn Profiles ----------
  const switchProfile = useCallback(
    async (profileId) => {
      if (isPrivate || !profileId || profileId === activeProfileIdRef.current) return;
      const lb = getLb();
      if (lb && lb.profiles && typeof lb.profiles.switchTo === 'function') {
        try {
          const res = await lb.profiles.switchTo(profileId);
          if (res && res.ok === false) {
            showToast(res.error || 'Could not switch profile.');
            return;
          }
        } catch (e) {
          showToast('Could not switch profile.');
          return;
        }
      }
      setActiveProfileId(profileId);
      updateSettings({ activeProfileId: profileId });
      // Show this profile's last tab, or open a fresh one.
      const tabsNow = tabsRef.current;
      const mine = tabsNow.filter((t) => (t.profileId || 'default') === profileId);
      if (mine.length > 0) {
        const last = mine[mine.length - 1];
        selectTab(last.id);
      } else {
        const tab = createTab(undefined, profileId);
        selectTab(tab.id);
      }
      setVaultEntries([]);
      setVaultBackend(null);
    },
    [isPrivate, createTab, selectTab, showToast, updateSettings],
  );

  const createProfile = useCallback(
    async (name) => {
      const lb = getLb();
      if (!lb || !lb.profiles || typeof lb.profiles.create !== 'function') return;
      try {
        const res = await lb.profiles.create(name);
        if (res && res.ok && res.profile) {
          setProfiles((prev) => [...prev, res.profile]);
          showToast(`Profile "${res.profile.name}" created.`);
        } else if (res && res.ok === false) {
          showToast(res.error || 'Could not create the profile.');
        }
      } catch (e) {
        showToast('Could not create the profile.');
      }
    },
    [showToast],
  );

  const deleteProfile = useCallback(
    async (id) => {
      const lb = getLb();
      if (!lb || !lb.profiles || typeof lb.profiles.delete !== 'function') return;
      try {
        const res = await lb.profiles.delete(id);
        if (res && res.ok) {
          setProfiles((prev) => prev.filter((p) => p.id !== id));
          setTabs((prev) => prev.filter((t) => (t.profileId || 'default') !== id));
          if (activeProfileIdRef.current === id) {
            setActiveProfileId('default');
            updateSettings({ activeProfileId: 'default' });
          }
          showToast('Profile deleted.');
        } else if (res && res.ok === false) {
          showToast(res.error || 'Could not delete the profile.');
        }
      } catch (e) {
        showToast('Could not delete the profile.');
      }
    },
    [showToast, updateSettings],
  );

  const reorderTabs = useCallback((dragId, dropId) => {
    setTabs((prev) => {
      const from = prev.findIndex((t) => t.id === dragId);
      const to = prev.findIndex((t) => t.id === dropId);
      if (from === -1 || to === -1 || from === to) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, []);

  // ---------- navigation ----------
  const navigateActive = useCallback(
    (rawInput) => {
      const url = resolveInput(rawInput, settingsRef.current);
      if (!url) return;
      const tabId = activeTabId;
      if (!tabId) return;
      lastActiveRef.current[tabId] = Date.now();
      setView('browser');
      const wv = webviewsRef.current[tabId];
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId
            ? { ...t, url, title: t.title === 'New Tab' ? url : t.title, activated: true, suspended: false, loading: true }
            : t,
        ),
      );
      if (wv && typeof wv.loadURL === 'function') {
        try {
          wv.loadURL(url);
          return;
        } catch (e) {}
      }
      // No live webview (suspended / not yet mounted): the webview mounts
      // with the stored URL via WebviewTab lazy-load.
    },
    [activeTabId],
  );

  const webviewAction = useCallback(
    (fnName, fallback) => {
      const wv = webviewsRef.current[activeTabId];
      if (wv && typeof wv[fnName] === 'function') {
        try {
          wv[fnName]();
          return;
        } catch (e) {}
      }
      const lb = getLb();
      if (lb && lb.nav && typeof lb.nav[fallback] === 'function') {
        try {
          lb.nav[fallback](activeTabId);
        } catch (e) {}
      }
    },
    [activeTabId],
  );

  const goBack = useCallback(() => webviewAction('goBack', 'goBack'), [webviewAction]);
  const goForward = useCallback(() => webviewAction('goForward', 'goForward'), [webviewAction]);
  const goReload = useCallback(() => {
    const wv = webviewsRef.current[activeTabId];
    const tab = tabsRef.current.find((t) => t.id === activeTabId);
    if (tab && tab.loading && wv && typeof wv.stop === 'function') {
      try {
        wv.stop();
        return;
      } catch (e) {}
    }
    webviewAction('reload', 'reload');
  }, [activeTabId, webviewAction]);
  const goHome = useCallback(() => navigateActive(settings.homePage), [navigateActive, settings.homePage]);

  // ---------- history ----------
  const appendHistory = useCallback(
    (entry) => {
      if (isPrivate) return; // private windows keep no history
      if (!entry || !isHttpUrl(entry.url)) return;
      setHistory((prev) => {
        if (prev.length > 0 && prev[0].url === entry.url) return prev; // dedupe consecutive
        const next = [
          { id: newId('hist'), url: entry.url, title: entry.title || entry.url, visitedAt: Date.now() },
          ...prev,
        ].slice(0, HISTORY_CAP);
        storeSet('history', next);
        return next;
      });
    },
    [storeSet],
  );

  const clearHistory = useCallback(() => {
    setHistory([]);
    storeSet('history', []);
  }, [storeSet]);

  const removeHistoryItem = useCallback(
    (id) => {
      setHistory((prev) => {
        const next = prev.filter((h) => h.id !== id);
        storeSet('history', next);
        return next;
      });
    },
    [storeSet],
  );

  // ---------- bookmarks ----------
  const activeBookmarked = !!(
    activeTab &&
    isHttpUrl(activeTab.url) &&
    bookmarks.some((b) => b.url === activeTab.url)
  );

  const toggleBookmark = useCallback(() => {
    if (!activeTab || !isHttpUrl(activeTab.url)) return;
    setBookmarks((prev) => {
      const existing = prev.find((b) => b.url === activeTab.url);
      const next = existing
        ? prev.filter((b) => b.url !== activeTab.url)
        : [
            { id: newId('bm'), url: activeTab.url, title: activeTab.title || activeTab.url, createdAt: Date.now() },
            ...prev,
          ];
      storeSet('bookmarks', next);
      return next;
    });
  }, [activeTab, storeSet]);

  const removeBookmark = useCallback(
    (id) => {
      setBookmarks((prev) => {
        const next = prev.filter((b) => b.id !== id);
        storeSet('bookmarks', next);
        return next;
      });
    },
    [storeSet],
  );

  // ---------- adblock / shield ----------
  const toggleWhitelist = useCallback(async () => {
    const lb = getLb();
    if (!activeTab || !lb || !lb.adblock || typeof lb.adblock.toggleWhitelist !== 'function') {
      showToast('Adblock controls are not available.');
      return;
    }
    try {
      const res = await lb.adblock.toggleWhitelist(activeTab.url);
      const whitelisted = res && typeof res === 'object' ? !!res.whitelisted : !!res;
      updateTab(activeTab.id, { whitelisted });
      const wv = webviewsRef.current[activeTab.id];
      if (wv && typeof wv.reload === 'function') wv.reload();
    } catch (e) {
      showToast('Could not change the whitelist for this site.');
    }
  }, [activeTab, showToast, updateTab]);

  // ---------- reader ----------
  const openReader = useCallback(async () => {
    const wv = webviewsRef.current[activeTabId];
    if (!wv) {
      showToast('No active page to read.');
      return;
    }
    let article = null;
    // Primary path (ARCHITECTURE.md): reader.js preload exposes
    // window.__LB_READER__.extract() inside the webview.
    try {
      article = await wv.executeJavaScript(
        'window.__LB_READER__ ? window.__LB_READER__.extract() : null',
      );
    } catch (e) {
      article = null;
    }
    // Fallback path: main-process lb.reader.extract(webContentsId).
    // NOTE: main resolves by webContents id, NOT by the renderer's tab id.
    if (!article) {
      const lb = getLb();
      if (lb && lb.reader && typeof lb.reader.extract === 'function') {
        try {
          const wcId = wv && typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : null;
          if (wcId) article = await lb.reader.extract(wcId);
        } catch (e) {
          article = null;
        }
      }
    }
    if (!article) {
      showToast('Reader not available on this page');
      return;
    }
    setReaderArticle(article);
  }, [activeTabId, showToast]);

  // ---------- downloads ----------
  const refreshJobs = useCallback(async () => {
    const lb = getLb();
    if (lb && lb.dl && typeof lb.dl.list === 'function') {
      try {
        const listed = await lb.dl.list();
        if (Array.isArray(listed)) {
          // Merge, don't replace: the manager keeps only in-memory jobs,
          // so after a restart list() is [] and a blind setJobs(listed)
          // would wipe the restored download history (and, via the
          // persist effect, the stored history too).
          setJobs((prev) => {
            const byId = new Map(prev.map((j) => [j.id, j]));
            for (const live of listed) byId.set(live.id, live);
            return [...byId.values()];
          });
        }
      } catch (e) {}
    }
  }, []);

  const startDownload = useCallback(
    async ({ url, formatId, format, filename, outDir, quality, title, thumbnail, duration }) => {
      const lb = getLb();
      if (!lb || !lb.dl || typeof lb.dl.start !== 'function') {
        showToast('Downloader is not available.');
        return null;
      }
      try {
        const jobId = await lb.dl.start({
          url,
          formatId: formatId || qualityToFormatId(quality || settingsRef.current.defaultQuality),
          format: format || settingsRef.current.defaultFormat,
          outDir: outDir || settingsRef.current.downloadDir || undefined,
          filename: filename || undefined,
        });
        const job = {
          id: jobId || newId('job'),
          url,
          title: title || filename || url,
          filename: filename || url,
          thumbnail: thumbnail || '',
          duration: typeof duration === 'number' ? duration : null,
          formatId,
          quality: quality || settingsRef.current.defaultQuality,
          format: format || settingsRef.current.defaultFormat,
          status: 'queued',
          percent: 0,
          createdAt: Date.now(),
        };
        // Replace-by-id (don't blindly prepend): a progress event for this
        // job may already have added a stub entry before this await
        // resolved, and prepending would show the download twice.
        setJobs((prev) => {
          const i = prev.findIndex((j) => j.id === job.id);
          if (i === -1) return [job, ...prev];
          const next = [...prev];
          next[i] = { ...next[i], ...job };
          return next;
        });
        showToast('Download started');
        return jobId;
      } catch (e) {
        showToast('Could not start download.');
        return null;
      }
    },
    [showToast],
  );

  // ---------- detected media (IDM-style grabber) ----------
  // Per-tab list, deduped by source+url. Cleared on navigation so a new
  // page starts with a fresh list.
  const addDetectedMedia = useCallback((tabId, media) => {
    if (!tabId || !media || !media.url) return;
    setDetectedByTab((prev) => {
      const list = prev[tabId] || [];
      const key = `${media.source || ''}|${media.url}`;
      if (list.some((m) => `${m.source || ''}|${m.url}` === key)) return prev;
      return { ...prev, [tabId]: [...list, media] };
    });
  }, []);

  const clearDetectedMedia = useCallback((tabId) => {
    setDetectedByTab((prev) => {
      if (!prev[tabId]) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
  }, []);

  // The download dialog opens when the user clicks the floating download
  // button on a video (preload source 'button') or the Download button in
  // the in-page popup (source 'popup'). Automatic detection (sources
  // 'video-tag' / 'audio-tag' / 'page-video' / 'performance' / 'network')
  // never pops the dialog on its own — those items land in the
  // detected-media list (toolbar badge + picker) instead.
  const handleVideoDetected = useCallback((tabId, video) => {
    if (!video) return;
    if (tabId) addDetectedMedia(tabId, video);
    if (video.source === 'button' || video.source === 'popup') setVideoDialog(video);
  }, [addDetectedMedia]);

  const handleVideoDialogStart = useCallback(
    async (selection) => {
      const video = videoDialog;
      setVideoDialog(null);
      if (!video) return;
      // DownloadDialog calls onStart({ formatId, quality, format, outDir }).
      // formatId may be undefined when no concrete format list was loaded;
      // the downloader then resolves `quality`/`format` itself.
      let formatId;
      let format;
      let quality;
      let outDir;
      if (typeof selection === 'string') {
        formatId = selection;
      } else if (selection && typeof selection === 'object') {
        formatId = selection.formatId || selection.id;
        quality = selection.quality;
        format = selection.format || selection.ext;
        outDir = selection.outDir;
      }
      await startDownload({
        url: video.url,
        formatId: formatId || quality,
        format,
        quality,
        outDir,
        filename: video.title || undefined,
        title: video.title || undefined,
        thumbnail: video.thumbnail || undefined,
        duration: video.duration,
      });
    },
    [videoDialog, startDownload],
  );

  const handleDownloadLinkConfirm = useCallback(async () => {
    const link = downloadLink;
    setDownloadLink(null);
    if (!link) return;
    await startDownload({
      url: link.url,
      formatId: 'direct',
      format: extensionOf(link.filename || link.url) || 'mp4',
      filename: link.filename || undefined,
    });
  }, [downloadLink, startDownload]);

  const dlAction = useCallback(
    (method, jobId) => async () => {
      const lb = getLb();
      if (lb && lb.dl && typeof lb.dl[method] === 'function') {
        try {
          await lb.dl[method](jobId);
        } catch (e) {
          showToast(`Could not ${method} download.`);
        }
        refreshJobs();
      }
    },
    [refreshJobs, showToast],
  );

  // DownloadManager callbacks receive the job id (string), not the job object.
  const openJobFolder = useCallback(
    async (jobId) => {
      const lb = getLb();
      try {
        if (lb && lb.dl && typeof lb.dl.openFolder === 'function') {
          await lb.dl.openFolder(jobId);
          return;
        }
      } catch (e) {}
      const job = jobsRef.current.find((j) => j.id === jobId || j.jobId === jobId);
      try {
        if (lb && lb.shell && typeof lb.shell.showItemInFolder === 'function' && job && job.path) {
          await lb.shell.showItemInFolder(job.path);
        }
      } catch (e) {}
    },
    [],
  );

  const clearDownloads = useCallback(() => {
    setJobs([]);
    storeSet('downloads', []);
  }, [storeSet]);

  // ---------- download list actions (IDM-style manager) ----------
  // Remove / delete / clear-completed update the local list directly
  // (refreshJobs() only merges, never removes) after telling main.
  const openJobFile = useCallback(
    async (jobId) => {
      const lb = getLb();
      try {
        if (lb && lb.dl && typeof lb.dl.openFile === 'function') {
          const ok = await lb.dl.openFile(jobId);
          if (!ok) showToast('File not found — it may have been moved or deleted.');
          return;
        }
      } catch (e) {}
      const job = jobsRef.current.find((j) => j.id === jobId || j.jobId === jobId);
      try {
        if (lb && lb.shell && typeof lb.shell.openPath === 'function' && job && job.filePath) {
          await lb.shell.openPath(job.filePath);
        }
      } catch (e) {}
    },
    [showToast],
  );

  const removeJob = useCallback(async (jobId) => {
    const lb = getLb();
    try {
      if (lb && lb.dl && typeof lb.dl.remove === 'function') await lb.dl.remove(jobId);
    } catch (e) {}
    setJobs((prev) => prev.filter((j) => j.id !== jobId && j.jobId !== jobId));
  }, []);

  const deleteJobFile = useCallback(async (jobId) => {
    const lb = getLb();
    try {
      if (lb && lb.dl && typeof lb.dl.deleteFile === 'function') await lb.dl.deleteFile(jobId);
    } catch (e) {}
    setJobs((prev) => prev.filter((j) => j.id !== jobId && j.jobId !== jobId));
  }, []);

  const clearCompletedJobs = useCallback(async () => {
    const lb = getLb();
    try {
      if (lb && lb.dl && typeof lb.dl.clearCompleted === 'function') {
        await lb.dl.clearCompleted();
      }
    } catch (e) {}
    setJobs((prev) => prev.filter((j) => j.status !== 'done'));
  }, []);

  const openDownloadsFolder = useCallback(async () => {
    const lb = getLb();
    const dir = settingsRef.current.downloadDir;
    if (dir && dir.trim()) {
      try {
        if (lb && lb.shell && typeof lb.shell.openPath === 'function') {
          await lb.shell.openPath(dir.trim());
          return;
        }
      } catch (e) {}
    }
    // No folder configured: fall back to a finished job's folder.
    const done = jobsRef.current.find((j) => j.status === 'done' && j.outDir);
    if (done) {
      try {
        if (lb && lb.shell && typeof lb.shell.openPath === 'function') {
          await lb.shell.openPath(done.outDir);
          return;
        }
      } catch (e) {}
    }
    showToast('Set a download folder in Settings first.');
  }, [showToast]);

  // ---------- PopCorn extensions ----------
  // ExtensionManager passes the full extension object (v0.3.0 interface
  // fix: v0.2.1 passed only the id, so disable never worked).
  const toggleExtension = useCallback(
    async (ext) => {
      const lb = getLb();
      if (!lb || !lb.ext || !ext) return;
      try {
        if (ext.enabled && typeof lb.ext.disable === 'function') await lb.ext.disable(ext.id);
        else if (!ext.enabled && typeof lb.ext.enable === 'function') await lb.ext.enable(ext.id);
      } catch (e) {
        showToast('Could not change extension state.');
      }
      refreshExtensions();
    },
    [refreshExtensions, showToast],
  );

  const removeExtension = useCallback(
    async (ext) => {
      const lb = getLb();
      if (!lb || !lb.ext || !ext) return;
      try {
        if (typeof lb.ext.remove === 'function') {
          const res = await lb.ext.remove(ext.id);
          if (res && res.ok === false && res.error) showToast(res.error);
        }
      } catch (e) {
        showToast('Could not remove extension.');
      }
      refreshExtensions();
    },
    [refreshExtensions, showToast],
  );

  const loadUnpacked = useCallback(async () => {
    const lb = getLb();
    if (lb && lb.ext && typeof lb.ext.loadUnpacked === 'function') {
      try {
        const res = await lb.ext.loadUnpacked();
        if (res && res.ok === false && !res.canceled) {
          showToast(res.error || 'Could not load unpacked extension.');
        } else if (res && res.ok) {
          showToast(`Extension "${res.name || res.id}" loaded.`);
        }
      } catch (e) {
        showToast('Could not load unpacked extension.');
      }
      refreshExtensions();
    }
  }, [refreshExtensions, showToast]);

  // No store any more: the extensions folder is where PopCorn extensions live.
  const openExtensionsFolder = useCallback(async () => {
    const lb = getLb();
    if (lb && lb.ext && typeof lb.ext.openFolder === 'function') {
      try {
        const res = await lb.ext.openFolder();
        if (res && res.ok === false && res.error) showToast(res.error);
      } catch (e) {
        showToast('Could not open the extensions folder.');
      }
    }
  }, [showToast]);

  // ---------- keyboard shortcuts ----------
  useEffect(() => {
    const onKey = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === 't') {
        e.preventDefault();
        newTab();
      } else if (key === 'w') {
        e.preventDefault();
        if (activeTabId) closeTab(activeTabId);
      } else if (key === 'f') {
        e.preventDefault();
        openFind();
      } else if (key === 'k') {
        e.preventDefault();
        if (searchInputRef.current) searchInputRef.current.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTabId, closeTab, newTab, openFind]);

  // ---------- render ----------
  const openBookmarkUrl = (url) => navigateActive(url);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-zinc-100 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <TabBar
        tabs={visibleTabs}
        activeId={activeTabId}
        onSelect={selectTab}
        onClose={closeTab}
        onNew={newTab}
        onReorder={reorderTabs}
        isPrivate={isPrivate}
      />
      <AddressBar
        tab={activeTab}
        bookmarked={activeBookmarked}
        detectedCount={activeDetected.length}
        activeDownloadCount={activeDownloadCount}
        onNavigate={navigateActive}
        onBack={goBack}
        onForward={goForward}
        onReload={goReload}
        onHome={goHome}
        onToggleBookmark={toggleBookmark}
        onToggleWhitelist={toggleWhitelist}
        onOpenDownloads={() => setDetectedPanelOpen((v) => !v)}
        onOpenDownloadsPage={() => setView('downloads')}
        onOpenReader={openReader}
        onToggleSidePanel={() => setSidePanelOpen((v) => !v)}
        sidePanelOpen={sidePanelOpen}
        onNewTab={newTab}
        onNewWindow={openNewWindow}
        onNewPrivateWindow={openNewPrivateWindow}
        onOpenBookmarks={openBookmarksPanel}
        onOpenHistory={() => setView('history')}
        onOpenExtensions={openExtensionsSettings}
        onOpenSettings={openSettings}
        isPrivate={isPrivate}
        searchInputRef={searchInputRef}
        searchEngineLabel={resolveSearchEngine(settings).label}
        onSearch={navigateActive}
        suspendedCount={suspendedCount}
        totalTabs={visibleTabs.length}
        memoryMB={memoryMB}
        onSleepNow={() => runSuspensionCheck(true)}
        profiles={profiles}
        activeProfileId={activeProfileId}
        onSwitchProfile={switchProfile}
        onManageProfiles={openProfilesSettings}
      />
      {/* Find in page (Ctrl+F) */}
      <FindBar
        open={findState.open}
        query={findState.query}
        result={findState.result}
        onQueryChange={onFindQueryChange}
        onNext={onFindNext}
        onPrev={onFindPrev}
        onClose={closeFind}
      />
      {/* "Save password?" prompt from the login-detect preload */}
      <PasswordSaveBar
        entry={passwordPrompt}
        onSave={savePasswordPrompt}
        onDismiss={() => setPasswordPrompt(null)}
      />
      <BookmarksBar bookmarks={bookmarks} onOpen={openBookmarkUrl} onRemove={removeBookmark} />

      <div className="flex min-h-0 flex-1">
        <SidePanel
          open={sidePanelOpen}
          view={view}
          onNavigate={(v) => setView(v)}
          bookmarks={bookmarks}
          onOpenBookmark={openBookmarkUrl}
          onRemoveBookmark={removeBookmark}
          onClose={() => setSidePanelOpen(false)}
        />

        <main className="relative flex min-w-0 flex-1 flex-col">
          {/* First-run default-browser banner: first launch only, until the
              user answers (either button or dismiss persists the answer). */}
          {settingsLoaded && !settings.defaultBrowserPromptAnswered && (
            <div className="flex shrink-0 items-center gap-3 border-b border-zinc-200 bg-amber-50 px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
              <span className="min-w-0 flex-1 text-sm text-zinc-800 dark:text-zinc-100">
                Set PopCorn Browser as your default browser?
              </span>
              <button
                type="button"
                onClick={setAsDefaultFromBanner}
                className="shrink-0 rounded-full bg-amber-500 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-amber-600"
              >
                Set as default
              </button>
              <button
                type="button"
                onClick={() => answerDefaultBrowserPrompt('not-now')}
                className="shrink-0 rounded-full px-3.5 py-1.5 text-sm text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Not now
              </button>
              <button
                type="button"
                aria-label="Dismiss"
                title="Dismiss"
                onClick={() => answerDefaultBrowserPrompt('dismissed')}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:bg-zinc-800"
              >
                ×
              </button>
            </div>
          )}

          {/* Detected-media picker (IDM-style grabber) for the active tab:
              opened from the toolbar Downloads button; non-modal, closes
              on X / outside click is handled by the picker itself via onClose. */}
          {detectedPanelOpen && view === 'browser' && (
            <DetectedMediaPanel
              items={activeDetected}
              onPick={(item) => {
                setDetectedPanelOpen(false);
                setVideoDialog(item);
              }}
              onOpenDownloads={() => {
                setDetectedPanelOpen(false);
                setView('downloads');
              }}
              onClose={() => setDetectedPanelOpen(false)}
            />
          )}

          {/* Browser view: one webview per live tab, only the active one shown. */}
          <div className={view === 'browser' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
            {visibleTabs.map((tab) => {
              if (!tab.activated || tab.suspended) return null;
              const isActive = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  className={isActive ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
                >
                  <WebviewTab
                    tab={tab}
                    partition={
                      isPrivate ? 'private' : partitionForProfile(tab.profileId || 'default')
                    }
                    onUpdate={(id, patch) => {
                      updateTab(id, patch);
                      if (patch.url) lastActiveRef.current[id] = Date.now();
                    }}
                    onHistory={(entry) => {
                      appendHistory(entry);
                      refreshBlockedCount(tab.id);
                    }}
                    onVideoDetected={handleVideoDetected}
                    onDownloadLink={(link) => setDownloadLink(link)}
                    onNavigate={clearDetectedMedia}
                    onNewWindow={(url) => {
                      const nt = createTab(url);
                      selectTab(nt.id);
                    }}
                    onLoginDetected={handleLoginDetected}
                    onLoginFormFound={handleLoginFormFound}
                    onPopcornApi={handlePopcornApi}
                    onFoundInPage={handleFoundInPage}
                    onWebviewReady={(id, el) => {
                      if (el) webviewsRef.current[id] = el;
                      else delete webviewsRef.current[id];
                    }}
                  />
                </div>
              );
            })}
            {activeTab && activeTab.suspended && (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-white dark:bg-zinc-950">
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  This tab was suspended to save resources.
                </p>
                <button
                  type="button"
                  onClick={() => selectTab(activeTab.id)}
                  className="rounded-full bg-amber-500 px-4 py-2 text-sm font-medium text-white hover:bg-amber-600"
                >
                  Reload tab
                </button>
              </div>
            )}
            {tabs.length === 0 && (
              <div className="flex flex-1 items-center justify-center">
                <button
                  type="button"
                  onClick={newTab}
                  className="rounded-full bg-amber-500 px-4 py-2 text-sm font-medium text-white hover:bg-amber-600"
                >
                  New tab
                </button>
              </div>
            )}
          </div>

          {view === 'history' && (
            <HistoryPage
              history={history}
              onOpen={openBookmarkUrl}
              onClear={clearHistory}
              onRemove={removeHistoryItem}
            />
          )}
          {view === 'downloads' && (
            <DownloadsPage
              jobs={jobs}
              downloadDir={settings.downloadDir}
              onRetry={(jobId) => dlAction('retry', jobId)()}
              onOpenFolder={openJobFolder}
              onOpenFile={openJobFile}
              onCancel={(jobId) => dlAction('cancel', jobId)()}
              onPause={(jobId) => dlAction('pause', jobId)()}
              onResume={(jobId) => dlAction('resume', jobId)()}
              onRemove={removeJob}
              onDeleteFile={deleteJobFile}
              onClearCompleted={clearCompletedJobs}
              onOpenDownloadsFolder={openDownloadsFolder}
            />
          )}
          {view === 'settings' && (
            <SettingsPage
              settings={settings}
              onChange={updateSettings}
              extensions={extensions}
              refusedExtensions={refusedExtensions}
              onToggleExtension={toggleExtension}
              onRemoveExtension={removeExtension}
              onLoadUnpacked={loadUnpacked}
              onOpenExtensionsFolder={openExtensionsFolder}
              onClearHistory={clearHistory}
              onClearDownloads={clearDownloads}
              defaultBrowser={defaultBrowser}
              onSetDefaultBrowser={setAsDefaultBrowser}
              onRefreshDefaultBrowserStatus={refreshDefaultBrowserStatus}
              scrollToSection={settingsScrollTarget}
              profiles={profiles}
              activeProfileId={activeProfileId}
              onCreateProfile={createProfile}
              onSwitchProfile={switchProfile}
              onDeleteProfile={deleteProfile}
              vaultEntries={vaultEntries}
              vaultBackend={vaultBackend}
              onDeleteVaultEntry={deleteVaultEntry}
              onRefreshVault={refreshVault}
            />
          )}
        </main>
      </div>

      {/* Video download dialog (from video-detect preload). */}
      {videoDialog && (
        <DownloadDialog
          video={videoDialog}
          onStart={handleVideoDialogStart}
          onClose={() => setVideoDialog(null)}
        />
      )}

      {/* Direct-file download confirmation (from download-link channel). */}
      {downloadLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-96 rounded-xl bg-white p-5 shadow-xl dark:bg-zinc-900">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Download this file?</h2>
            <p className="mt-2 break-all text-sm text-zinc-600 dark:text-zinc-300">
              {downloadLink.filename || downloadLink.url}
            </p>
            <p className="mt-1 break-all text-xs text-zinc-400">{downloadLink.url}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDownloadLink(null)}
                className="rounded-full px-4 py-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDownloadLinkConfirm}
                className="rounded-full bg-amber-500 px-4 py-2 text-sm font-medium text-white hover:bg-amber-600"
              >
                Download
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reader overlay. */}
      {readerArticle && (
        <ReaderView
          article={readerArticle}
          onClose={() => setReaderArticle(null)}
          fontSize={settings.readerFontSize}
          theme={settings.readerTheme}
          onFontSize={(size) => updateSettings({ readerFontSize: size })}
          onTheme={(theme) => updateSettings({ readerTheme: theme })}
        />
      )}

      {/* Toast. */}
      {toast && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full bg-zinc-900 px-4 py-2 text-sm text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
          {toast}
        </div>
      )}
    </div>
  );
}
