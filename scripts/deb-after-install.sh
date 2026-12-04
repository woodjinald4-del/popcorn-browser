#!/bin/sh
# PopCorn Browser .deb after-install hook (wired as `deb.afterInstall` in
# package.json; electron-builder/fpm runs it from the generated postinst).
#
# Chromium's SUID sandbox helper must be owned by root and have mode 4755,
# or Electron refuses to start for a normal user with:
#   FATAL: The SUID sandbox helper binary was found, but is not configured
#   correctly. ... chrome-sandbox ... owned by root and has mode 4755.
# (exit 133). electron-builder's generated postinst only chmods 4755 when
# user namespaces FAIL, which they don't on modern distros, so the helper
# ships 0755 and every non-root launch dies. Set the bit unconditionally
# here. The `|| true` keeps a failed chmod from breaking the install —
# the desktop file's Exec line also passes --no-sandbox, so the sandbox
# path is bypassed even if this bit is ever lost.
chmod 4755 "/opt/PopCorn Browser/chrome-sandbox" || true

# The .desktop file ships inside the package at mode 0660 (build-time
# umask 027), so a normal user cannot read it and the applications-menu
# entry may not appear at all. Fix it at install time (v0.2.1).
chmod 644 "/usr/share/applications/popcorn-browser.desktop" || true

# Directories must be traversable too: the build leaves them at 0770,
# which blocks normal users from entering /opt/"PopCorn Browser" at all
# (Permission denied even with the launcher at 0755 — found 2026-11-21
# on MyHiggsfield, same build environment).
chmod -R a+rX "/opt/PopCorn Browser" || true
