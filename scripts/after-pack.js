'use strict';

/**
 * electron-builder `afterPack` hook — PopCorn Browser root launcher.
 *
 * Problem (verified 2026-11-20): when launched as root, Electron exits
 * immediately with
 *   FATAL: Running as root without --no-sandbox is not supported.
 * (exit code 133, "Trace/breakpoint trap") — the app never opens, with no
 * window and no other explanation. The FATAL fires during Electron
 * startup, BEFORE the app's main.js is even loaded, so no in-app fix
 * (`app.commandLine.appendSwitch('no-sandbox')` in src/main/main.js) can
 * catch it — that call was tested and the process still died with no
 * main-process output at all.
 *
 * Fix: this hook runs after packing (on the unpacked `linux-unpacked`
 * directory) but before the AppImage / .deb are built from it, so the
 * wrapper lands in both artifacts. It renames the real Electron binary
 * `<name>` to `<name>.bin` and puts a small POSIX shell script in its
 * place, under the original name, that adds `--no-sandbox` when it
 * detects uid 0 and otherwise passes the launch through unchanged
 * (sandbox stays on for normal users). Everything that launches the app
 * — the AppImage AppRun (`$APPDIR/<name>`), the .deb's
 * `/usr/bin/<name>` symlink, the desktop file's `Exec=` line, and a
 * direct terminal launch — goes through the wrapper, because they all
 * resolve to this same file. The wrapper resolves its own path with
 * `readlink -f`, so it also works when invoked through the /usr/bin
 * symlink.
 *
 * Wired in package.json: `"build": { "afterPack": "scripts/after-pack.js" }`.
 * No rebuild-time network or root access is needed; the hook only moves
 * files inside the already-packed output directory. If it cannot
 * identify the app binary it throws, failing the build loudly instead
 * of shipping a broken launcher.
 */

const fs = require('fs');
const path = require('path');

// Top-level executables in the unpacked dir that are NOT the app binary.
const IGNORED_BINARIES = new Set(['chrome-sandbox', 'chrome_crashpad_handler']);

function wrapperScript(realBinary) {
  return `#!/bin/sh
# PopCorn Browser launcher (installed by scripts/after-pack.js, electron-builder afterPack hook).
#
# Chromium refuses to run as root without --no-sandbox, and Electron dies
# before the app's own code loads — so this wrapper adds the flag when it
# detects uid 0. Non-root launches pass through unchanged (sandbox stays on).
SELF="$(readlink -f "$0")"
DIR="$(dirname "$SELF")"
if [ "$(id -u)" = "0" ]; then
  exec "$DIR/${realBinary}" --no-sandbox "$@"
else
  exec "$DIR/${realBinary}" "$@"
fi
`;
}

/**
 * Identify the app binary inside the unpacked output directory.
 * Tries the packager's known names first, then falls back to "the only
 * top-level executable that is not a Chromium helper".
 */
function findAppBinary(appOutDir, packager) {
  const candidates = [];
  if (packager && packager.appInfo) {
    if (packager.appInfo.productFilename) candidates.push(packager.appInfo.productFilename);
    if (packager.appInfo.name) candidates.push(packager.appInfo.name);
  }
  candidates.push('popcorn-browser');

  for (const name of candidates) {
    const candidatePath = path.join(appOutDir, name);
    try {
      if (fs.statSync(candidatePath).isFile()) {
        fs.accessSync(candidatePath, fs.constants.X_OK);
        return name;
      }
    } catch (_) {
      // Not present / not executable — try the next candidate.
    }
  }

  const found = fs.readdirSync(appOutDir).filter((entry) => {
    if (IGNORED_BINARIES.has(entry)) return false;
    if (entry.endsWith('.so') || entry.includes('.')) return false;
    const entryPath = path.join(appOutDir, entry);
    try {
      if (!fs.statSync(entryPath).isFile()) return false;
      fs.accessSync(entryPath, fs.constants.X_OK);
      return true;
    } catch (_) {
      return false;
    }
  });
  if (found.length === 1) return found[0];
  throw new Error(
    `[after-pack] could not identify the app binary in ${appOutDir} ` +
      `(candidates tried: ${candidates.join(', ')}; fallback found: ${found.join(', ') || 'none'})`
  );
}

module.exports = async function afterPack(context) {
  // Windows/macOS: this hook only installs the Linux root-aware launcher
  // wrapper (a POSIX shell script). Skip on any non-Linux pack, where the
  // app binary is a .exe, not a POSIX executable.
  const plat = (context.packager && context.packager.platform && context.packager.platform.name) || null;
  const hasExe = fs.existsSync(path.join(context.appOutDir, 'PopCorn Browser.exe'));
  if ((plat && plat !== 'linux') || (!plat && hasExe)) {
    console.log('[after-pack] Skipping Linux launcher wrapper (platform: ' + (plat || 'unknown, .exe found') + ')');
    return;
  }

  const appOutDir = context.appOutDir;
  const exeName = findAppBinary(appOutDir, context.packager);
  const exePath = path.join(appOutDir, exeName);
  const realPath = path.join(appOutDir, `${exeName}.bin`);

  if (fs.existsSync(realPath)) {
    throw new Error(`[after-pack] ${realPath} already exists — refusing to overwrite (hook ran twice?)`);
  }

  fs.renameSync(exePath, realPath);
  fs.writeFileSync(exePath, wrapperScript(`${exeName}.bin`), { mode: 0o755 });
  // writeFileSync's mode is masked by the process umask (e.g. 027 strips
  // group/other write AND the group/other execute bits it would otherwise
  // keep, leaving 0750), so a normal user then gets "Permission denied"
  // (exit 126) before anything runs. chmod explicitly so the packaged
  // wrapper is always 0755 regardless of the build-time umask.
  fs.chmodSync(exePath, 0o755);

  // Normalize modes across the whole unpacked tree: the build umask
  // (027) + setgid workspace leave directories at 0770, so a normal
  // user cannot even traverse into /opt/"PopCorn Browser" (Permission
  // denied on launch even with the launcher itself at 0755 — found
  // 2026-11-21 on MyHiggsfield, same build environment). Directories
  // become 0755; files keep executability (0755) or become 0644.
  const stack = [appOutDir];
  while (stack.length) {
    const dir = stack.pop();
    fs.chmodSync(dir, 0o755);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(p);
      else if (entry.isFile()) {
        fs.chmodSync(p, fs.statSync(p).mode & 0o111 ? 0o755 : 0o644);
      }
    }
  }

  console.log(
    `[after-pack] Installed root-aware launcher: ${exeName} -> ${exeName}.bin (adds --no-sandbox when run as root)`
  );
};
