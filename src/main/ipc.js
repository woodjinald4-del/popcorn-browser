'use strict';

/**
 * PopCorn Browser IPC registrations (main process).
 *
 * All channels from ARCHITECTURE.md are registered here. main.js calls
 * registerIpcHandlers() once at startup and passes the pieces each handler
 * needs; this file owns no window or session creation itself.
 *
 * Channel naming: every invoke channel is prefixed `lb:` and mirrors the
 * window.lb surface exposed by src/preload/main-preload.js:
 *
 *   lb:store-get / lb:store-set            -> store.get / store.set
 *   lb:settings-get / lb:settings-set      -> store.getSettings / setSettings
 *   lb:app-version / lb:default-browser-get / lb:default-browser-set
 *                                          -> Electron app (About dialog,
 *                                             default-browser status/set)
 *   lb:new-window / lb:new-private-window  -> open a new browser window
 *   lb:profiles-*                          -> PopCorn Profiles (settings +
 *                                             sessions + vault files)
 *   lb:vault-*                             -> encrypted password vault
 *                                             (src/passwords/vault.js)
 *   lb:dl-*                                -> src/downloader/manager.js
 *   lb:adblock-get-count / lb:adblock-toggle-whitelist -> src/adblock/index.js
 *   lb:ext-*                               -> PopCorn extensions
 *                                             (src/popcorn-extensions/)
 *   lb:popcorn-api                         -> window.popcorn calls from
 *                                             content scripts (storage/tabs)
 *   lb:app-memory                          -> process memory (Seed indicator)
 *   lb:shell-open-path / lb:shell-show-item-in-folder -> Electron shell
 *
 * Navigation (lb.nav.*) has NO main-process handler by design: tab navigation
 * is renderer-side (the renderer owns the <webview> elements). The preload
 * dispatches a `lb:nav` window event and the renderer performs the webview
 * action — see src/preload/main-preload.js and src/main/MODULE.md.
 *
 * Optional modules (downloader / adblock / extensions) are loaded by main.js
 * with graceful fallback: if a module file is missing or fails to load, the
 * handler still exists and returns { ok: false, error: ... } instead of
 * crashing, so the app starts and the rest of the browser keeps working.
 */

const { app, ipcMain, dialog, shell, BrowserWindow, webContents } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const profiles = require('./profiles');

/** Error result shape returned when an optional module is not available. */
function moduleUnavailable(moduleName) {
  return { ok: false, error: `${moduleName} module is not available in this build` };
}

function registerIpcHandlers(deps) {
  const {
    store,
    session,
    sendToRenderer,
    broadcastToRenderers,
    sendToGuestOwner,
    modules,
    createWindow,
    getSessionForProfile,
    vaultFor,
    deleteProfileData,
    getMemoryInfo,
  } = deps;
  const downloader = modules.downloader || null;
  const adblock = modules.adblock || null;
  const popcornExtensions = modules.popcornExtensions || null;
  const reader = modules.reader || null;

  // --------------------------------------------------------------- reader ---
  // Synchronous preload-path lookup: the sandboxed renderer preload
  // cannot require('path'), so main answers with absolute paths.
  // The webview <preload> attribute only accepts file: URLs, so the
  // paths are returned as file:// URLs (asar paths included).
  ipcMain.on('lb:get-preload-paths', (event) => {
    const preloadDir = path.join(__dirname, '..', 'preload');
    const fileUrl = (name) => pathToFileURL(path.join(preloadDir, name)).href;
    event.returnValue = {
      webviewPreload: fileUrl('webview-preload.js'),
      videoDetectPreload: fileUrl('webview-preload.js'),
      readerPreload: fileUrl('reader.js'),
    };
  });

  // Main-process article extraction (src/reader/index.js). The renderer
  // passes the guest webview's webContents id, NOT its own tab id.
  if (reader && typeof reader.registerIpc === 'function') {
    reader.registerIpc(ipcMain);
  }

  // ---------------------------------------------------------------- store ---
  ipcMain.handle('lb:store-get', (_event, key) => store.get(key));

  ipcMain.handle('lb:store-set', (_event, key, value) => store.set(key, value));

  // ------------------------------------------------------------- settings ---
  ipcMain.handle('lb:settings-get', () => store.getSettings());

  ipcMain.handle('lb:settings-set', (_event, patch) => {
    const merged = store.setSettings(patch);
    // Live-apply downloader settings (download folder, concurrency).
    try {
      if (downloader && typeof downloader.setOptions === 'function') {
        downloader.setOptions({
          downloadDir: merged.downloadDir,
          maxConcurrent: merged.maxConcurrentDownloads,
        });
      }
    } catch (_) { /* downloader settings are best-effort */ }
    return merged;
  });

  // ------------------------------------------------------------------ app ---
  // App-level helpers: version (for the About dialog), default-browser
  // status/set (Settings -> General + first-run banner), and opening a new
  // browser window from the hamburger menu.
  ipcMain.handle('lb:app-version', () => {
    try {
      return app.getVersion();
    } catch (err) {
      return '0.2.0';
    }
  });

  // Current default-browser status, checked live via xdg-settings on Linux.
  // The app is the default browser only when it handles BOTH http and https.
  function defaultBrowserStatus() {
    const http = app.isDefaultProtocolClient('http');
    const https = app.isDefaultProtocolClient('https');
    return { ok: true, isDefault: http && https, http, https };
  }

  ipcMain.handle('lb:default-browser-get', () => {
    try {
      return defaultBrowserStatus();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lb:default-browser-set', () => {
    try {
      const httpOk = app.setAsDefaultProtocolClient('http');
      const httpsOk = app.setAsDefaultProtocolClient('https');
      const status = defaultBrowserStatus();
      if (!status.isDefault) {
        // Report the real outcome honestly: registration can fail (or be
        // left pending) when xdg-settings/the desktop environment refuses
        // it, even though setAsDefaultProtocolClient itself did not throw.
        return {
          ...status,
          ok: false,
          error:
            `PopCorn Browser could not register as the default handler ` +
            `(http: ${httpOk ? 'registered' : 'failed'}, ` +
            `https: ${httpsOk ? 'registered' : 'failed'}). ` +
            `Your desktop environment may need you to confirm the change, ` +
            `or check System Settings > Default Applications.`,
        };
      }
      return { ...status, ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Open a new browser window (normal or private). The window itself is
  // created by main.js (createBrowserWindow) and passed in through deps,
  // so there is exactly one place that knows the window options.
  ipcMain.handle('lb:new-window', () => {
    try {
      createWindow({ isPrivate: false });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lb:new-private-window', () => {
    try {
      createWindow({ isPrivate: true });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // -------------------------------------------------------------- memory ---
  // Process memory for the Seed indicator (renderer): how much the whole
  // browser currently holds, so the UI can show an honest "saved" estimate
  // next to the suspended-tab count.
  ipcMain.handle('lb:app-memory', () => {
    try {
      return getMemoryInfo();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ------------------------------------------------------------- profiles ---
  // PopCorn Profiles: several accounts at once, each with its own session
  // partition, cookie jar, storage and password vault. Sessions are
  // permanent (persist: partitions) — a signed-in account survives closing
  // the app, restarting it, and updating it. See src/main/profiles.js.
  function profilesSnapshot() {
    const settings = store.getSettings();
    const list = profiles.normalizeProfiles(settings.profiles);
    return { profiles: list, activeProfileId: settings.activeProfileId || 'default' };
  }

  ipcMain.handle('lb:profiles-list', () => profilesSnapshot());

  ipcMain.handle('lb:profiles-create', async (_event, name) => {
    const settings = store.getSettings();
    const list = profiles.normalizeProfiles(settings.profiles);
    const id = profiles.newProfileId(name, list.map((x) => x.id));
    const colors = ['#F59E0B', '#0EA5E9', '#22C55E', '#EC4899', '#8B5CF6', '#EF4444'];
    const profile = {
      id,
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : id,
      color: colors[list.length % colors.length],
    };
    list.push(profile);
    store.setSettings({ profiles: list });
    broadcastToRenderers('lb:profiles-changed', profilesSnapshot());
    // Wire the new session now (download routing + media detection) so
    // its first tab already behaves like the others.
    try {
      if (typeof getSessionForProfile === 'function') getSessionForProfile(id);
    } catch (_) { /* lazy wiring on first tab otherwise */ }
    return { ok: true, profile };
  });

  ipcMain.handle('lb:profiles-rename', async (_event, id, name) => {
    const cleanId = profiles.sanitizeId(id);
    if (!cleanId) return { ok: false, error: 'Invalid profile id.' };
    const settings = store.getSettings();
    const list = profiles.normalizeProfiles(settings.profiles);
    const entry = list.find((x) => x.id === cleanId);
    if (!entry) return { ok: false, error: 'Unknown profile.' };
    entry.name = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : entry.name;
    store.setSettings({ profiles: list });
    broadcastToRenderers('lb:profiles-changed', profilesSnapshot());
    return { ok: true, profile: entry };
  });

  ipcMain.handle('lb:profiles-switch', async (_event, id) => {
    const cleanId = profiles.sanitizeId(id) || 'default';
    const settings = store.getSettings();
    const list = profiles.normalizeProfiles(settings.profiles);
    if (!list.some((x) => x.id === cleanId)) {
      return { ok: false, error: 'Unknown profile.' };
    }
    store.setSettings({ activeProfileId: cleanId });
    broadcastToRenderers('lb:profiles-changed', profilesSnapshot());
    try {
      if (typeof getSessionForProfile === 'function') getSessionForProfile(cleanId);
    } catch (_) { /* lazy wiring on first tab otherwise */ }
    return { ok: true, activeProfileId: cleanId };
  });

  ipcMain.handle('lb:profiles-delete', async (_event, id) => {
    const cleanId = profiles.sanitizeId(id);
    if (!cleanId || cleanId === 'default') {
      return { ok: false, error: 'The Default profile cannot be deleted.' };
    }
    const settings = store.getSettings();
    const list = profiles.normalizeProfiles(settings.profiles);
    if (!list.some((x) => x.id === cleanId)) {
      return { ok: false, error: 'Unknown profile.' };
    }
    // Clear the partition + vault file first, then forget the profile.
    try {
      if (typeof deleteProfileData === 'function') await deleteProfileData(cleanId);
    } catch (err) {
      return { ok: false, error: `Could not delete the profile data: ${err.message}` };
    }
    const remaining = list.filter((x) => x.id !== cleanId);
    const patch = { profiles: remaining };
    if (settings.activeProfileId === cleanId) patch.activeProfileId = 'default';
    store.setSettings(patch);
    broadcastToRenderers('lb:profiles-changed', profilesSnapshot());
    return { ok: true };
  });

  // --------------------------------------------------------------- vault ---
  // Encrypted password vault (src/passwords/vault.js), one per profile.
  // Private windows have no vault: the renderer never calls these with
  // profileId 'private', and main refuses it too — a private window must
  // never write credentials to disk.
  function vaultGuard(profileId) {
    const id = profiles.sanitizeId(profileId) || 'default';
    if (id === 'private') return { ok: false, error: 'Passwords are not saved in private windows.' };
    return { ok: true, id };
  }

  ipcMain.handle('lb:vault-status', async (_event, profileId) => {
    const guard = vaultGuard(profileId);
    if (!guard.ok) return guard;
    try {
      return { ok: true, profileId: guard.id, ...vaultFor(guard.id).status() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lb:vault-list', async (_event, profileId) => {
    const guard = vaultGuard(profileId);
    if (!guard.ok) return guard;
    try {
      const entries = vaultFor(guard.id).loadEntries();
      return { ok: true, entries };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lb:vault-save', async (_event, profileId, entry) => {
    const guard = vaultGuard(profileId);
    if (!guard.ok) return guard;
    try {
      if (!entry || typeof entry !== 'object') throw new Error('vault entry is required');
      const origin = typeof entry.origin === 'string' ? entry.origin : '';
      const username = typeof entry.username === 'string' ? entry.username : '';
      const password = typeof entry.password === 'string' ? entry.password : '';
      if (!/^https?:\/\//i.test(origin)) throw new Error('vault entry needs an http(s) origin');
      if (!password) throw new Error('vault entry needs a password');
      const vault = vaultFor(guard.id);
      const entries = vault.loadEntries();
      const now = Date.now();
      const existing = entries.find((e) => e.origin === origin && e.username === username);
      let savedId;
      if (existing) {
        existing.password = password;
        existing.title = entry.title || existing.title || origin;
        existing.updatedAt = now;
        savedId = existing.id;
      } else {
        savedId = `vault-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        entries.push({
          id: savedId,
          origin,
          username,
          password,
          title: entry.title || origin,
          createdAt: now,
          updatedAt: now,
        });
      }
      const backend = vault.saveEntries(entries);
      // The password itself is never logged; only the origin + backend.
      return { ok: true, id: savedId, backend };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lb:vault-delete', async (_event, profileId, id) => {
    const guard = vaultGuard(profileId);
    if (!guard.ok) return guard;
    try {
      const vault = vaultFor(guard.id);
      const entries = vault.loadEntries().filter((e) => e.id !== id);
      vault.saveEntries(entries);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lb:vault-get-for-origin', async (_event, profileId, origin) => {
    const guard = vaultGuard(profileId);
    if (!guard.ok) return guard;
    try {
      const entries = vaultFor(guard.id).loadEntries();
      const match = entries.find((e) => e.origin === origin) || null;
      return { ok: true, entry: match };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ----------------------------------------------------------- downloader ---
  // The downloader module (src/downloader/manager.js) owns all of these.
  // Expected exports (see src/main/MODULE.md): getFormats(url), start(opts),
  // pause(jobId), resume(jobId), cancel(jobId), retry(jobId),
  // openFolder(jobId), list(). Progress is pushed by the module through the
  // emitter wired in main.js, which sends `lb:dl-progress` to the renderer.
  ipcMain.handle('lb:dl-get-formats', async (_event, url) => {
    if (!downloader || typeof downloader.getFormats !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.getFormats(url);
  });

  ipcMain.handle('lb:dl-start', async (_event, opts) => {
    if (!downloader || typeof downloader.start !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.start(opts);
  });

  ipcMain.handle('lb:dl-pause', async (_event, jobId) => {
    if (!downloader || typeof downloader.pause !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.pause(jobId);
  });

  ipcMain.handle('lb:dl-resume', async (_event, jobId) => {
    if (!downloader || typeof downloader.resume !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.resume(jobId);
  });

  ipcMain.handle('lb:dl-cancel', async (_event, jobId) => {
    if (!downloader || typeof downloader.cancel !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.cancel(jobId);
  });

  ipcMain.handle('lb:dl-retry', async (_event, jobId) => {
    if (!downloader || typeof downloader.retry !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.retry(jobId);
  });

  ipcMain.handle('lb:dl-open-folder', async (_event, jobId) => {
    if (!downloader || typeof downloader.openFolder !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.openFolder(jobId);
  });

  ipcMain.handle('lb:dl-open-file', async (_event, jobId) => {
    if (!downloader || typeof downloader.openFile !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.openFile(jobId);
  });

  ipcMain.handle('lb:dl-remove', async (_event, jobId) => {
    if (!downloader || typeof downloader.remove !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.remove(jobId);
  });

  ipcMain.handle('lb:dl-delete-file', async (_event, jobId) => {
    if (!downloader || typeof downloader.deleteFile !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.deleteFile(jobId);
  });

  ipcMain.handle('lb:dl-clear-completed', async () => {
    if (!downloader || typeof downloader.clearCompleted !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.clearCompleted();
  });

  ipcMain.handle('lb:dl-list', async () => {
    if (!downloader || typeof downloader.list !== 'function') {
      return moduleUnavailable('Downloader');
    }
    return downloader.list();
  });

  // -------------------------------------------------------------- adblock ---
  ipcMain.handle('lb:adblock-get-count', async (_event, tabId) => {
    if (adblock && typeof adblock.getCount === 'function') {
      return adblock.getCount(tabId);
    }
    return { blocked: 0, trackers: 0 };
  });

  ipcMain.handle('lb:adblock-toggle-whitelist', async (_event, url) => {
    if (adblock && typeof adblock.toggleWhitelist === 'function') {
      return adblock.toggleWhitelist(url);
    }
    // Fallback when the adblock module is not loaded: still maintain the
    // whitelist in settings.adblockWhitelist so the toggle works and the
    // adblock module picks the list up once it is present.
    try {
      const hostname = new URL(url).hostname;
      const settings = store.getSettings();
      const list = Array.isArray(settings.adblockWhitelist)
        ? [...settings.adblockWhitelist]
        : [];
      const index = list.indexOf(hostname);
      const whitelisted = index === -1;
      if (whitelisted) list.push(hostname);
      else list.splice(index, 1);
      store.setSettings({ adblockWhitelist: list });
      return { whitelisted };
    } catch (err) {
      return { ok: false, error: `Invalid URL for whitelist toggle: ${err.message}` };
    }
  });

  // ----------------------------------------------------------- extensions ---
  // PopCorn extensions (src/popcorn-extensions/index.js). This REPLACES the
  // Chrome extension system v0.2.1 used: there is no Chrome Web Store
  // route any more, no manifest.json loading, and no electron-chrome-
  // extensions code in the build. An extension is a folder with a
  // popcorn.json manifest; the loader refuses Chrome manifests (see
  // POPCORN-EXTENSIONS.md). The renderer calls these through lb.ext.*.
  ipcMain.handle('lb:ext-list', async () => {
    if (popcornExtensions && typeof popcornExtensions.list === 'function') {
      try {
        return { ok: true, ...popcornExtensions.list() };
      } catch (err) {
        return { ok: false, error: err.message, extensions: [], refused: [] };
      }
    }
    return moduleUnavailable('PopCorn Extensions');
  });

  ipcMain.handle('lb:ext-enable', async (_event, id) => {
    if (popcornExtensions && typeof popcornExtensions.enable === 'function') {
      return popcornExtensions.enable(id);
    }
    return moduleUnavailable('PopCorn Extensions');
  });

  ipcMain.handle('lb:ext-disable', async (_event, id) => {
    if (popcornExtensions && typeof popcornExtensions.disable === 'function') {
      return popcornExtensions.disable(id);
    }
    return moduleUnavailable('PopCorn Extensions');
  });

  ipcMain.handle('lb:ext-remove', async (_event, id) => {
    if (popcornExtensions && typeof popcornExtensions.remove === 'function') {
      return popcornExtensions.remove(id);
    }
    return moduleUnavailable('PopCorn Extensions');
  });

  ipcMain.handle('lb:ext-load-unpacked', async () => {
    if (popcornExtensions && typeof popcornExtensions.loadUnpacked === 'function') {
      return popcornExtensions.loadUnpacked();
    }
    return moduleUnavailable('PopCorn Extensions');
  });

  // Open the managed extensions folder in the file manager (this is where
  // PopCorn extensions live; there is no store to browse any more).
  ipcMain.handle('lb:ext-open-folder', async () => {
    if (!popcornExtensions || !popcornExtensions.extensionsDir) {
      return moduleUnavailable('PopCorn Extensions');
    }
    try {
      const fs = require('fs');
      fs.mkdirSync(popcornExtensions.extensionsDir, { recursive: true });
      const error = await shell.openPath(popcornExtensions.extensionsDir);
      return error ? { ok: false, error } : { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // -------------------------------------------- window.popcorn API calls ---
  // A content script calls window.popcorn.storage.* / tabs.create; the call
  // travels preload -> webview ipc-message -> renderer -> here, and the
  // answer travels back to the exact webview that asked (by webContentsId).
  // The extension id comes from the preload bridge (set by main when the
  // script was injected), never from page JavaScript alone.
  ipcMain.handle('lb:popcorn-api', async (_event, payload) => {
    const { webContentsId, requestId, method, args, extensionId } = payload || {};
    const wc = webContentsId ? webContents.fromId(Number(webContentsId)) : null;
    const respond = (result, error) => {
      if (wc && !wc.isDestroyed() && typeof sendToGuestOwner === 'function') {
        sendToGuestOwner(wc, 'lb:popcorn-api-response', {
          webContentsId: Number(webContentsId),
          requestId,
          result: error ? undefined : result,
          error: error || undefined,
        });
      }
      return { ok: !error, result, error };
    };
    try {
      if (!popcornExtensions) return respond(undefined, 'PopCorn Extensions are not available.');
      if (!extensionId || typeof extensionId !== 'string') {
        return respond(undefined, 'No extension id on this popcorn API call.');
      }
      if (method === 'storage.local.get') {
        const keys = args && 'keys' in args ? args.keys : null;
        return respond(popcornExtensions.storageGet(extensionId, keys));
      }
      if (method === 'storage.local.set') {
        if (!args || !args.items) return respond(undefined, 'storage.set needs an items object.');
        if (!popcornExtensions.storageSet(extensionId, args.items).ok) {
          return respond(undefined, 'storage.set failed.');
        }
        return respond({ ok: true });
      }
      if (method === 'storage.local.remove') {
        if (!args || !('keys' in args)) return respond(undefined, 'storage.remove needs keys.');
        popcornExtensions.storageRemove(extensionId, args.keys);
        return respond({ ok: true });
      }
      if (method === 'tabs.create') {
        const url = args && typeof args.url === 'string' ? args.url : undefined;
        // Open the tab in the same window the extension runs in.
        if (wc && !wc.isDestroyed() && typeof sendToGuestOwner === 'function') {
          sendToGuestOwner(wc, 'lb:open-url-in-tab', url);
        } else {
          sendToRenderer('lb:open-url-in-tab', url);
        }
        return respond({ ok: true });
      }
      return respond(undefined, `Unknown popcorn API method: ${method}`);
    } catch (err) {
      return respond(undefined, err.message);
    }
  });

  // ---------------------------------------------------------------- shell ---
  ipcMain.handle('lb:shell-open-path', async (_event, filePath) => {
    const error = await shell.openPath(filePath);
    return error ? { ok: false, error } : { ok: true };
  });

  ipcMain.handle('lb:shell-show-item-in-folder', (_event, filePath) => {
    shell.showItemInFolder(filePath);
    return { ok: true };
  });
}

module.exports = { registerIpcHandlers };
