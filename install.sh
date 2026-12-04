#!/usr/bin/env bash
#
# PopCorn Browser — system dependency installer (Linux).
#
# Installs the two external tools the video downloader needs:
#   ffmpeg  — merges separate video/audio streams
#   yt-dlp  — fetches video formats and downloads
#
# Usage:   ./install.sh
#          sudo ./install.sh        (only needed if your package manager
#                                    asks for root; the script uses sudo
#                                    itself when it is available)
#
# Behaviour:
#   * Idempotent: tools that are already installed are skipped, never
#     reinstalled.
#   * Detects the distro from /etc/os-release and uses its package manager
#     first (apt / dnf / pacman).
#   * yt-dlp fallback, in order: pip (or pipx) -> direct binary download to
#     /usr/local/bin/yt-dlp (needs write access there, uses sudo if present).
#   * ffmpeg fallback: prints how to get a static build; the script does NOT
#     download ffmpeg binaries from third parties on its own.
#   * Prints what it did at every step and exits non-zero with a clear
#     message if a required tool still cannot be installed.
#
set -u
# NOTE: no `set -e` — each step is checked explicitly so failures produce a
# clear message instead of a bare exit code.

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  fi
fi

log()   { printf '[install] %s\n' "$*"; }
warn()  { printf '[install] WARNING: %s\n' "$*" >&2; }
fail()  { printf '[install] ERROR: %s\n' "$*" >&2; exit 1; }

have() { command -v "$1" >/dev/null 2>&1; }

# --- Distro detection -------------------------------------------------------
# /etc/os-release is present on every systemd distro (Ubuntu, Debian, Fedora,
# Arch, openSUSE, ...). ID is the distro id (ubuntu, debian, fedora, arch);
# ID_LIKE lists the family it belongs to (debian, rhel, arch).
DISTRO_ID=""
DISTRO_LIKE=""
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  DISTRO_ID="${ID:-}"
  DISTRO_LIKE="${ID_LIKE:-}"
fi

PKG_MANAGER=""
case "$DISTRO_ID $DISTRO_LIKE" in
  *apt*|*debian*|*ubuntu*) PKG_MANAGER="apt" ;;
  *dnf*|*fedora*|*rhel*|*centos*) PKG_MANAGER="dnf" ;;
  *pacman*|*arch*) PKG_MANAGER="pacman" ;;
  *)
    if have apt-get; then PKG_MANAGER="apt";
    elif have dnf; then PKG_MANAGER="dnf";
    elif have pacman; then PKG_MANAGER="pacman";
    fi
    ;;
esac

log "Detected distro: ${DISTRO_ID:-unknown} (family: ${DISTRO_LIKE:-unknown}), package manager: ${PKG_MANAGER:-none}"

# --- Package-manager install -------------------------------------------------
install_via_pm() {
  # $1 = package name as known by the distro's package manager.
  local pkg="$1"
  case "$PKG_MANAGER" in
    apt)
      $SUDO apt-get update -qq \
        && $SUDO apt-get install -y "$pkg"
      ;;
    dnf)
      $SUDO dnf install -y "$pkg"
      ;;
    pacman)
      $SUDO pacman -S --needed --noconfirm "$pkg"
      ;;
    *)
      return 1
      ;;
  esac
}

# --- ffmpeg -------------------------------------------------------------------
if have ffmpeg; then
  log "ffmpeg already installed: $(ffmpeg -version 2>/dev/null | head -n 1)"
else
  log "ffmpeg not found — installing via package manager..."
  if [ -n "$PKG_MANAGER" ] && install_via_pm ffmpeg; then
    log "ffmpeg installed via $PKG_MANAGER."
  else
    warn "Could not install ffmpeg with the package manager."
  fi
fi

if ! have ffmpeg; then
  cat <<'EOF' >&2
[install] ERROR: ffmpeg is still missing.
[install] Install it yourself with one of these, then re-run ./install.sh:
[install]   Ubuntu/Debian:  sudo apt-get install ffmpeg
[install]   Fedora:         sudo dnf install ffmpeg   (may need the RPM Fusion repo)
[install]   Arch:           sudo pacman -S ffmpeg
[install]   Static build:   https://johnvansickle.com/ffmpeg/ — extract the
[install]   archive and place the `ffmpeg` binary in /usr/local/bin or ~/.local/bin.
EOF
  fail "ffmpeg is required for video downloads (merging audio + video)."
fi

# --- yt-dlp ---------------------------------------------------------------------
if have yt-dlp; then
  log "yt-dlp already installed: $(yt-dlp --version 2>/dev/null | head -n 1)"
else
  log "yt-dlp not found — installing via package manager..."
  installed=0
  if [ -n "$PKG_MANAGER" ] && install_via_pm yt-dlp; then
    installed=1
    log "yt-dlp installed via $PKG_MANAGER."
  fi

  if [ "$installed" -eq 0 ]; then
    log "Package-manager install did not provide yt-dlp — trying pip..."
    if have pipx; then
      pipx install yt-dlp && installed=1
    elif have pip3; then
      pip3 install --user --upgrade yt-dlp && installed=1
    elif have pip; then
      pip install --user --upgrade yt-dlp && installed=1
    fi
    if [ "$installed" -eq 1 ]; then
      log "yt-dlp installed via pip. (Make sure ~/.local/bin is in your PATH.)"
    fi
  fi

  if [ "$installed" -eq 0 ]; then
    log "pip not available — downloading the standalone yt-dlp binary..."
    YTDLP_URL="https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
    if $SUDO curl -fsSL "$YTDLP_URL" -o /usr/local/bin/yt-dlp \
        || $SUDO wget -q "$YTDLP_URL" -O /usr/local/bin/yt-dlp; then
      $SUDO chmod a+rx /usr/local/bin/yt-dlp
      installed=1
      log "yt-dlp binary downloaded to /usr/local/bin/yt-dlp."
    else
      warn "Direct download of the yt-dlp binary failed."
    fi
  fi

  if [ "$installed" -eq 0 ] || ! have yt-dlp; then
    fail "Could not install yt-dlp. Install it manually (sudo apt-get install yt-dlp, pip install yt-dlp, or https://github.com/yt-dlp/yt-dlp) and re-run ./install.sh."
  fi
fi

# --- Summary --------------------------------------------------------------------
log "Done."
log "  ffmpeg: $(command -v ffmpeg) — $(ffmpeg -version 2>/dev/null | head -n 1)"
log "  yt-dlp: $(command -v yt-dlp) — version $(yt-dlp --version 2>/dev/null | head -n 1)"
log "Next steps:"
log "  npm install        # install PopCorn Browser's Node dependencies"
log "  npm run dev        # run in development mode"
log "  npm run build:linux  # build AppImage + .deb into release/"
