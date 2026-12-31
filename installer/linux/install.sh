#!/usr/bin/env bash
# Morax installer for Linux (x86_64).
#
#   bash installer/linux/install.sh            install, with a wizard (a GTK window from wizard.py; otherwise
#                                              zenity, whiptail, or plain prompts)
#   bash installer/linux/install.sh --help     all options
#
# Where the app comes from, in this order: the files packed into Morax-Setup-x86_64.run; a build in
# ./dist next to this repository; with --from-source, a fresh build (npm ci && npm run dist:linux); otherwise
# the latest GitHub release, checked against its SHA256SUMS. On Debian, Ubuntu, Mint and Pop!_OS it installs
# the .deb through apt; elsewhere it installs the AppImage into ~/.local/opt/morax (or /opt with --system).
set -Eeuo pipefail

readonly APP_NAME="Morax"
readonly DESKTOP_ID="morax.desktop"
readonly PKG="morax"
readonly REPO="NexusSin/inkwell-pdf-reader-and-editor"
readonly RELEASE_URL="https://github.com/${REPO}/releases/latest/download"
readonly APPIMAGE_NAME="Morax-x86_64.AppImage"
readonly DEB_REGEX='^morax_[0-9A-Za-z.+~-]+_amd64\.deb$'
readonly ICON_SIZES=(16 24 32 48 64 128 256 512)

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "$SCRIPT_DIR/../.." && pwd)
DATA_HOME=${XDG_DATA_HOME:-$HOME/.local/share}
STATE_DIR="$DATA_HOME/morax-installer"
STATE_FILE="$STATE_DIR/state"

OPT_YES=0 OPT_UNINSTALL=0 OPT_FROM_SOURCE=0 OPT_SYSTEM=0 OPT_APPIMAGE=0 OPT_DRY_RUN=0 OPT_SKIP_APPARMOR=0
OPT_DEFAULT=ask          # ask | yes | no: make Morax the default PDF viewer
OPT_SHORTCUT=0 OPT_NO_GUI=0
OPT_MACHINE=0 OPT_PROBE=0 # for wizard.py: --machine-progress (no questions, progress as lines) and --probe
ORIG_ARGS=("$@")         # handed to wizard.py, which runs this script again with them
THUMBNAILER_SRC="$SCRIPT_DIR/morax.thumbnailer"
PAYLOAD_DIR=""            # set by the .run stub with --payload-dir, after checks (never from the environment)
UI=plain                 # zenity | whiptail | plain | none (--yes)
ROOT_TOOL=""             # none (already root) | pkexec | sudo
WORK="" LOG="" PROGRESS_PID="" PROGRESS_OPEN=0 SHORTCUT=""
USER_OPS=() ROOT_OPS=()

usage() {
  cat <<EOF
Install ${APP_NAME} on Linux (x86_64).

Usage: bash install.sh [options]

  -y, --yes             install without questions (Debian/Ubuntu: the .deb; elsewhere: the AppImage for you)
      --system          install for everyone on this computer (needs your password)
      --appimage        install the AppImage even on Debian/Ubuntu systems
      --from-source     build the app from this repository first (needs Node.js 22 and npm)
      --default-viewer  make ${APP_NAME} the default app for PDF files (without asking)
      --no-default-viewer
                        leave the default PDF app alone (without asking)
      --desktop-shortcut
                        also put a shortcut to ${APP_NAME} on your desktop
      --no-gui          use the zenity, whiptail or plain wizard rather than the graphical one
      --skip-apparmor   on Ubuntu 24.04+, install the AppImage without the AppArmor profile its sandbox needs
                        (${APP_NAME} won't start until you allow it yourself)
      --uninstall       remove everything this installer added
      --dry-run         print what would be done, change nothing
  -h, --help            show this help

Without --from-source the app comes from Morax-Setup-x86_64.run when the installer runs from it, then
from ./dist next to this repository, then from the latest release on GitHub (checked against SHA256SUMS).
EOF
}

# ---------- small helpers ----------

have() { command -v "$1" >/dev/null 2>&1; }

# apparmor_parser and ldconfig live in /usr/sbin, which isn't on every user's PATH.
find_tool() {
  local t=$1 d
  for d in /usr/sbin /sbin /usr/bin /bin; do
    if [[ -x "$d/$t" ]]; then printf '%s\n' "$d/$t"; return 0; fi
  done
  if have "$t"; then command -v "$t"; return 0; fi
  return 1
}

log() { if [[ -n "$LOG" ]]; then printf '%s\n' "$*" >>"$LOG"; fi; }

# A folder only you can change: yours, a real folder (not a link), not writable by group or others.
private_dir() {
  local st
  [[ -d $1 && ! -L $1 ]] || return 1
  st=$(stat -c '%u %a' -- "$1" 2>/dev/null) || return 1
  [[ ${st% *} == "$(id -u)" ]] && (( (8#${st#* } & 8#022) == 0 ))
}

# Where temp folders go: $TMPDIR if it is private, or a shared sticky folder like /tmp; otherwise /var/tmp
# (on disk: the unpacked app is about 300 MB, and /tmp is often in memory).
tmp_base() {
  local d=${TMPDIR:-} st mode
  if [[ -n $d ]] && private_dir "$d"; then printf '%s\n' "$d"; return; fi
  if [[ -n $d && -d $d && ! -L $d ]] && st=$(stat -c '%u %a' -- "$d" 2>/dev/null); then
    mode=$((8#${st#* }))
    if [[ ${st% *} == 0 ]] && (( (mode & 8#1000) && (mode & 8#002) )); then printf '%s\n' "$d"; return; fi
  fi
  printf '/var/tmp\n'
}

cleanup() {
  if [[ -n "$PROGRESS_PID" ]]; then kill "$PROGRESS_PID" 2>/dev/null || true; fi
  if [[ -n "$WORK" && -d "$WORK" ]]; then rm -rf -- "$WORK"; fi
}
trap cleanup EXIT

die() {
  local msg=$1 tail_log=""
  progress_end
  if [[ -n "$LOG" && -s "$LOG" ]]; then tail_log=$(tail -n 15 -- "$LOG"); fi
  if [[ -n "$tail_log" ]]; then msg+=$'\n\nLast lines of the log:\n'"$tail_log"; fi
  ui_error "$msg"
  exit 1
}

on_error() { die "Something went wrong (line $1 of the installer)."; }
trap 'on_error $LINENO' ERR

# Pango markup, for zenity's text.
markup() { local s=$1; s=${s//&/&amp;}; s=${s//</&lt;}; s=${s//>/&gt;}; printf '%s' "$s"; }

# ---------- the wizard's UI: zenity, whiptail, plain prompts, or none (--yes) ----------

ui_init() {
  if (( OPT_YES )); then UI=none
  elif [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] && have zenity; then UI=zenity
  elif [[ -t 0 && -t 1 ]] && have whiptail; then UI=whiptail
  elif [[ -r /dev/tty ]] && { true </dev/tty; } 2>/dev/null; then UI=plain
  else
    printf 'No terminal or display to ask questions on. Run again with --yes.\n' >&2
    exit 2
  fi
}

ui_info() {   # title text
  case $UI in
    zenity) zenity --info --title="$1" --text="$(markup "$2")" --width=480 2>/dev/null || true ;;
    whiptail) whiptail --title "$1" --msgbox "$2" 20 74 || true ;;
    *) printf '\n== %s ==\n%s\n' "$1" "$2" ;;
  esac
}

ui_error() {  # text
  case $UI in
    zenity) zenity --error --title="$APP_NAME" --text="$(markup "$1")" --width=520 2>/dev/null || true ;;
    whiptail) whiptail --title "$APP_NAME" --msgbox "$1" 22 76 || true ;;
    *) printf '\nError: %s\n' "$1" >&2 ;;
  esac
}

ui_yesno() {  # title text yes-label no-label default(yes|no) -> status 0 for yes
  local title=$1 text=$2 yes=$3 no=$4 def=$5 ans
  case $UI in
    none) [[ $def == yes ]] ;;
    zenity) zenity --question --title="$title" --text="$(markup "$text")" --ok-label="$yes" --cancel-label="$no" --width=480 2>/dev/null ;;
    whiptail)
      if [[ $def == no ]]; then whiptail --title "$title" --yes-button "$yes" --no-button "$no" --defaultno --yesno "$text" 20 74
      else whiptail --title "$title" --yes-button "$yes" --no-button "$no" --yesno "$text" 20 74; fi ;;
    plain)
      printf '\n== %s ==\n%s\n' "$title" "$text"
      while true; do
        if [[ $def == yes ]]; then printf '%s? [Y/n] ' "$yes"; else printf '%s? [y/N] ' "$yes"; fi
        read -r ans </dev/tty || ans=""
        case ${ans,,} in
          '') [[ $def == yes ]]; return ;;
          y|yes) return 0 ;;
          n|no) return 1 ;;
        esac
      done ;;
  esac
}

ui_choose() {  # title text default tag label [tag label ...] -> prints the chosen tag; status 1 if cancelled
  local title=$1 text=$2 def=$3; shift 3
  local -a args=() tags=()
  local i n ans
  case $UI in
    none) printf '%s\n' "$def" ;;
    zenity)
      while (( $# )); do
        if [[ $1 == "$def" ]]; then args+=(TRUE "$1" "$2"); else args+=(FALSE "$1" "$2"); fi
        shift 2
      done
      zenity --list --radiolist --title="$title" --text="$(markup "$text")" --column=" " --column=tag --column=Option \
        --hide-column=2 --print-column=2 --hide-header --width=620 --height=320 "${args[@]}" 2>/dev/null ;;
    whiptail)
      while (( $# )); do
        if [[ $1 == "$def" ]]; then args+=("$1" "$2" ON); else args+=("$1" "$2" OFF); fi
        shift 2
      done
      whiptail --title "$title" --radiolist "$text" 20 78 6 "${args[@]}" 3>&1 1>&2 2>&3 ;;
    plain)
      # The menu goes to the terminal: standard output is the answer, which the caller captures.
      printf '\n== %s ==\n%s\n' "$title" "$text" >/dev/tty
      i=0
      while (( $# )); do
        i=$((i + 1)); tags+=("$1")
        printf '  %d) %s%s\n' "$i" "$2" "$([[ $1 == "$def" ]] && printf ' (default)')" >/dev/tty
        shift 2
      done
      while true; do
        printf 'Choose 1-%d, or q to cancel: ' "$i" >/dev/tty
        read -r ans </dev/tty || return 1
        if [[ -z $ans ]]; then printf '%s\n' "$def"; return 0; fi
        if [[ $ans == q ]]; then return 1; fi
        if [[ $ans =~ ^[0-9]+$ ]] && (( ans >= 1 && ans <= i )); then n=$((ans - 1)); printf '%s\n' "${tags[$n]}"; return 0; fi
      done ;;
  esac
}

progress_start() {  # title
  case $UI in
    zenity|whiptail)
      mkfifo -- "$WORK/progress"
      if [[ $UI == zenity ]]; then
        zenity --progress --title="$1" --text="Starting…" --percentage=0 --auto-close --no-cancel --width=480 \
          <"$WORK/progress" 2>/dev/null &
      else
        whiptail --title "$1" --gauge "Starting…" 8 74 0 <"$WORK/progress" &
      fi
      PROGRESS_PID=$!
      exec 3>"$WORK/progress" ;;
    *) exec 3>&1 ;;
  esac
  PROGRESS_OPEN=1
}

progress() {  # percent message
  log "== $2"
  (( PROGRESS_OPEN )) || return 0
  case $UI in
    zenity) printf '%s\n# %s\n' "$1" "$2" >&3 ;;
    whiptail) printf 'XXX\n%s\n%s\nXXX\n' "$1" "$2" >&3 ;;
    *) if (( OPT_MACHINE )); then printf 'PROGRESS %s %s\n' "$1" "$2" >&3; else printf '==> %s\n' "$2" >&3; fi ;;
  esac
}

progress_end() {
  (( PROGRESS_OPEN )) || return 0
  PROGRESS_OPEN=0
  if [[ $UI == zenity || $UI == whiptail ]]; then printf '100\n' >&3 || true; fi
  exec 3>&-
  if [[ -n "$PROGRESS_PID" ]]; then wait "$PROGRESS_PID" 2>/dev/null || true; PROGRESS_PID=""; fi
}

# ---------- the system ----------

is_apt_system() { have dpkg && have apt-get; }

have_libfuse2() {
  local ldc f
  if ldc=$(find_tool ldconfig) && "$ldc" -p 2>/dev/null | grep -q 'libfuse\.so\.2'; then return 0; fi
  for f in /usr/lib/x86_64-linux-gnu/libfuse.so.2 /lib/x86_64-linux-gnu/libfuse.so.2 /usr/lib64/libfuse.so.2 /usr/lib/libfuse.so.2; do
    [[ -e $f ]] && return 0
  done
  return 1
}

# ok | restricted (Ubuntu 24.04+: AppArmor only lets profiled programs use unprivileged user namespaces)
#    | disabled (no unprivileged user namespaces at all: Chromium needs its setuid sandbox helper)
userns_state() {
  local f=/proc/sys/kernel/apparmor_restrict_unprivileged_userns
  if [[ -r $f && $(<"$f") == 1 && $(cat /sys/module/apparmor/parameters/enabled 2>/dev/null || true) == Y ]]; then
    echo restricted; return
  fi
  f=/proc/sys/kernel/unprivileged_userns_clone
  if [[ -r $f && $(<"$f") == 0 ]]; then echo disabled; return; fi
  f=/proc/sys/user/max_user_namespaces
  if [[ -r $f && $(<"$f") == 0 ]]; then echo disabled; return; fi
  echo ok
}

# shellcheck disable=SC2016  # ${Status} is dpkg-query's format syntax, not the shell's
deb_installed() { dpkg-query -W -f='${Status}' "$PKG" 2>/dev/null | grep -q 'install ok installed'; }

user_tag() { local u; u=$(id -un); printf '%s' "${u//[^A-Za-z0-9_-]/_}"; }

# Paths for an AppImage install, by scope.
set_scope_paths() {  # user | system
  if [[ $1 == system ]]; then
    PREFIX=/opt/morax
    APPS_DIR=/usr/local/share/applications
    ICONS_DIR=/usr/local/share/icons/hicolor
    BIN_LINK=/usr/local/bin/morax
    THUMBNAILERS_DIR=/usr/local/share/thumbnailers
    PROFILE_NAME=morax-appimage
    WHO=root
  else
    PREFIX="$HOME/.local/opt/morax"
    APPS_DIR="$DATA_HOME/applications"
    ICONS_DIR="$DATA_HOME/icons/hicolor"
    BIN_LINK="$HOME/.local/bin/morax"
    THUMBNAILERS_DIR="$DATA_HOME/thumbnailers"
    PROFILE_NAME="morax-appimage-$(user_tag)"
    WHO=user
  fi
  PROFILE_FILE="/etc/apparmor.d/$PROFILE_NAME"
}

# ---------- planned steps: collected, shown by --dry-run, then run as you and/or as root in one go ----------

op() {  # user|root command [args...]
  local who=$1 line; shift
  line=$(printf '%q ' "$@")
  if [[ $who == root ]]; then ROOT_OPS+=("$line"); else USER_OPS+=("$line"); fi
}

op_raw() {  # user|root shell-line
  if [[ $1 == root ]]; then ROOT_OPS+=("$2"); else USER_OPS+=("$2"); fi
}

# Root's steps run from a folder that root creates ($R, made at the top of the root script). A file is copied in
# and its SHA-256 checked again there, so swapping the original after the password prompt has no effect.
op_root_stage() {  # source name sha256
  op_raw root "install -m 600 -- $(printf '%q' "$1") \"\$R/$2\""
  op_raw root "[ \"\$(sha256sum -- \"\$R/$2\" | cut -d' ' -f1)\" = $(printf '%q' "$3") ] || { echo '$2 changed after it was checked; nothing was installed.' >&2; exit 3; }"
  op_raw root "chmod 644 \"\$R/$2\""   # readable by apt's _apt user only once it has passed the check
}

op_root_text() {  # name content: written by root from text inside the script
  op_raw root "cat >\"\$R/$1\" <<'MORAX_TEXT_END'
$2
MORAX_TEXT_END"
}

# pkexec shows a password dialog; sudo asks in the terminal. Called before the progress dialog opens, so a
# terminal prompt never lands on top of it (sudo -v caches the password for the steps that follow).
pick_root_tool() {
  if (( EUID == 0 )); then ROOT_TOOL=none
  elif (( OPT_MACHINE )); then
    # The graphical wizard has no terminal for sudo to ask in; the system's own password dialog it is.
    have pkexec || die "Installing for everyone needs pkexec (PolicyKit), which this system doesn't have. Choose \"Just for me\", or run the installer in a terminal."
    ROOT_TOOL=pkexec
  elif { [[ $UI == zenity ]] || [[ ! -t 0 ]]; } && have pkexec; then ROOT_TOOL=pkexec
  elif have sudo; then ROOT_TOOL=sudo
  elif have pkexec; then ROOT_TOOL=pkexec
  else die "This step needs administrator rights, but neither pkexec nor sudo is available."; fi
  if [[ $ROOT_TOOL == sudo ]]; then
    sudo -v || die "sudo did not accept the password, so nothing was installed."
  fi
}

write_steps() {  # file lines...
  local f=$1; shift
  { printf '#!/bin/bash\nset -eu\numask 022\n'; printf '%s\n' "$@"; } >"$f"
}

# shellcheck disable=SC2016
run_steps() {
  local status=0
  if (( ${#USER_OPS[@]} )); then write_steps "$WORK/steps-user.sh" "${USER_OPS[@]}"; fi
  local root_script=""
  if (( ${#ROOT_OPS[@]} )); then
    root_script=$(printf '%s\n' 'set -eu' 'umask 022' 'R=$(mktemp -d /var/tmp/morax-root.XXXXXX)' 'chmod 755 "$R"' "trap 'rm -rf \"\$R\"' EXIT" "${ROOT_OPS[@]}")
  fi
  if (( OPT_DRY_RUN )); then
    if (( ${#USER_OPS[@]} )); then
      printf '\n[dry run] as %s:\n' "$(id -un)"; printf '  %s\n' "${USER_OPS[@]}"
      bash -n "$WORK/steps-user.sh" || die "The planned steps are not valid shell (an installer bug)."
    fi
    if [[ -n $root_script ]]; then
      printf '\n[dry run] as root (one pkexec or sudo prompt):\n%s\n' "$root_script"
      bash -n -c "$root_script" || die "The planned root steps are not valid shell (an installer bug)."
    fi
    return 0
  fi
  if (( ${#USER_OPS[@]} )); then
    bash "$WORK/steps-user.sh" >>"$LOG" 2>&1 || die "Could not finish the steps in your home folder."
  fi
  if (( ${#ROOT_OPS[@]} )); then
    log "== running as root via ${ROOT_TOOL}"
    # The script goes on the command line, not in a file you own; /bin/bash, not whatever bash is on your PATH.
    case $ROOT_TOOL in
      none) /bin/bash -c "$root_script" >>"$LOG" 2>&1 || status=$? ;;
      pkexec) pkexec /bin/bash -c "$root_script" >>"$LOG" 2>&1 || status=$? ;;
      # The log is the user's own file, so it is written as the user (the braces make that explicit); only the script runs as root.
      sudo) { sudo /bin/bash -c "$root_script"; } >>"$LOG" 2>&1 || status=$? ;;
      *) die "There are steps that need administrator rights, but no way to run them was chosen (an installer bug). Nothing that needs them was done." ;;
    esac
    if (( status == 126 || status == 127 )) && [[ $ROOT_TOOL == pkexec ]]; then
      die "The password prompt was closed, so nothing that needs administrator rights was done."
    elif (( status )); then
      die "A step that needs administrator rights failed (exit code $status)."
    fi
  fi
}

# ---------- getting the app: payload, ./dist, a source build, or the GitHub release ----------

sha256_of() {
  if have sha256sum; then sha256sum -- "$1" | cut -d' ' -f1
  else shasum -a 256 -- "$1" | cut -d' ' -f1; fi
}

# Refuses a file whose name isn't in SHA256SUMS or whose hash differs.
verify_sum() {  # file sumsfile
  local name expected actual
  name=$(basename -- "$1")
  expected=$(awk -v n="$name" '{ f = $2; sub(/^\*/, "", f); if (f == n) { print $1; exit } }' "$2")
  [[ -n $expected ]] || die "SHA256SUMS has no entry for $name, so it can't be checked. Nothing was installed."
  actual=$(sha256_of "$1")
  if [[ ${expected,,} != "${actual,,}" ]]; then
    die "The checksum of $name does not match SHA256SUMS. The file may be damaged or tampered with, so nothing was installed.
Expected: $expected
Got:      $actual"
  fi
  log "checksum ok: $name $actual"
}

fetch() {  # url output
  log "download $1"
  if have curl; then curl -q -fL --proto '=https' --proto-redir '=https' --tlsv1.2 --retry 3 --silent --show-error -o "$2" "$1" >>"$LOG" 2>&1
  elif have wget; then wget --https-only -q -O "$2" "$1" >>"$LOG" 2>&1
  else die "Downloading needs curl or wget. Install one of them, or build a package first (npm run dist:linux)."; fi
}

newest_deb_in() {  # dir -> prints the newest morax_*_amd64.deb name in it
  local d=$1 f
  local -a names=()
  for f in "$d"/morax_*_amd64.deb; do [[ -f $f ]] && names+=("$(basename -- "$f")"); done
  (( ${#names[@]} )) || return 1
  printf '%s\n' "${names[@]}" | sort -V | tail -n 1
}

is_repo() { [[ -f "$REPO_ROOT/package.json" ]] && grep -q '"name": "morax"' "$REPO_ROOT/package.json"; }

dist_has_package() {
  is_repo || return 1
  if [[ $MODE == deb ]]; then newest_deb_in "$REPO_ROOT/dist" >/dev/null; else [[ -f "$REPO_ROOT/dist/$APPIMAGE_NAME" ]]; fi
}

# Sets SOURCE_KIND (payload | dist | build | download) and SOURCE_DIR; prepare_files then fills APP_FILE.
choose_source() {
  if [[ -n $PAYLOAD_DIR ]]; then
    SOURCE_KIND=payload SOURCE_DIR=$PAYLOAD_DIR
  elif (( OPT_FROM_SOURCE )); then
    is_repo || die "--from-source needs the installer to run from a copy of the Morax repository."
    SOURCE_KIND=build SOURCE_DIR="$REPO_ROOT/dist"
  elif dist_has_package; then
    SOURCE_KIND=dist SOURCE_DIR="$REPO_ROOT/dist"
  else
    SOURCE_KIND=download SOURCE_DIR="$WORK/download"
  fi
}

source_text() {
  case $SOURCE_KIND in
    payload) echo "from this setup file" ;;
    dist) echo "from the package already built in $SOURCE_DIR" ;;
    build) echo "built from the source in $REPO_ROOT (npm ci && npm run dist:linux; this takes a few minutes)" ;;
    download) echo "downloaded from the latest release on GitHub (about 110 MB) and checked against its SHA256SUMS" ;;
  esac
}

prepare_files() {
  local name
  case $SOURCE_KIND in
    build)
      have npm || die "--from-source needs Node.js 22 and npm."
      (( EUID != 0 )) || die "Please don't build as root. Run the installer as yourself; it asks for a password when it needs one."
      progress 10 "Building ${APP_NAME} from source (this takes a few minutes)…"
      if (( OPT_DRY_RUN )); then printf '[dry run] would run in %s: npm ci && npm run dist:linux\n' "$REPO_ROOT"
      else (cd -- "$REPO_ROOT" && npm ci && npm run dist:linux) >>"$LOG" 2>&1 || die "The build failed."; fi ;;
    download)
      if (( OPT_DRY_RUN )); then
        if [[ $MODE == deb ]]; then APP_FILE="$SOURCE_DIR/morax_LATEST_amd64.deb"; else APP_FILE="$SOURCE_DIR/$APPIMAGE_NAME"; fi
        printf '[dry run] would download %s/SHA256SUMS and %s, and refuse it on a checksum mismatch\n' "$RELEASE_URL" "$(basename -- "$APP_FILE")"
        APP_SHA="<sha256-of-the-download>"
        return 0
      fi
      progress 10 "Downloading the checksums…"
      mkdir -p -- "$SOURCE_DIR"
      fetch "$RELEASE_URL/SHA256SUMS" "$SOURCE_DIR/SHA256SUMS" || die "Could not download SHA256SUMS from $RELEASE_URL."
      ;;
  esac
  if [[ $MODE == deb ]]; then
    if [[ $SOURCE_KIND == download ]]; then
      name=$(awk '{ f = $2; sub(/^\*/, "", f); print f }' "$SOURCE_DIR/SHA256SUMS" | grep -E "$DEB_REGEX" | sort -V | tail -n 1 || true)
      [[ -n $name ]] || die "The latest release lists no .deb package in its SHA256SUMS."
    elif (( OPT_DRY_RUN )) && [[ $SOURCE_KIND == build ]]; then
      name=$(newest_deb_in "$SOURCE_DIR" || echo "morax_VERSION_amd64.deb")
    else
      name=$(newest_deb_in "$SOURCE_DIR") || die "No morax_*_amd64.deb in $SOURCE_DIR."
    fi
    [[ $name =~ $DEB_REGEX ]] || die "Unexpected package name: $name"
  else
    name=$APPIMAGE_NAME
  fi
  APP_FILE="$SOURCE_DIR/$name"
  if [[ $SOURCE_KIND == download ]]; then
    progress 25 "Downloading $name…"
    fetch "$RELEASE_URL/$name" "$APP_FILE" || die "Could not download $name from $RELEASE_URL."
  fi
  if [[ ! -f $APP_FILE ]] && (( OPT_DRY_RUN )) && [[ $SOURCE_KIND == build ]]; then APP_SHA="<sha256-of-the-build>"; return; fi
  [[ -f $APP_FILE ]] || die "Missing $APP_FILE."
  if [[ -f "$SOURCE_DIR/SHA256SUMS" ]]; then
    progress 40 "Checking $name…"
    verify_sum "$APP_FILE" "$SOURCE_DIR/SHA256SUMS"
  elif [[ $SOURCE_KIND == payload || $SOURCE_KIND == download ]]; then
    die "SHA256SUMS is missing, so $name can't be checked. Nothing was installed."
  fi
  APP_SHA=$(sha256_of "$APP_FILE")
}

# ---------- install: the .deb ----------

plan_install_deb() {
  local name
  name=$(basename -- "$APP_FILE")
  op_root_stage "$APP_FILE" "$name" "$APP_SHA"
  op_raw root "export DEBIAN_FRONTEND=noninteractive"
  # Without --reinstall, apt takes a package of the installed version (with the same size and dependencies) for the
  # one already there, says it is "already the newest version" and installs nothing, successfully. A rebuild that
  # keeps its version number would never be installed.
  op_raw root "apt-get install -y --reinstall \"\$R/$name\""
  # Then dpkg must list this package's own files and checksums, so a run that installed nothing can't pass.
  op_raw root "if dpkg-deb -I \"\$R/$name\" md5sums >\"\$R/md5sums\" 2>/dev/null; then cmp -s -- \"\$R/md5sums\" \"\$(dpkg-query --control-path $PKG md5sums)\" || { echo 'apt-get finished, but the installed $PKG package is not the one from this setup.' >&2; exit 4; }; fi"
}

# ---------- install: the AppImage ----------

desktop_entry() {  # launcher-path
  local exec=$1
  if [[ $exec == *' '* ]]; then exec="\"$exec\""; fi
  cat <<EOF
[Desktop Entry]
Type=Application
Name=${APP_NAME}
GenericName=PDF Reader and Editor
Comment=Read, fill in, mark up and sign PDFs
Exec=${exec} %U
TryExec=$1
Icon=morax
Terminal=false
Categories=Office;
MimeType=application/pdf;
Keywords=pdf;reader;viewer;editor;sign;signature;annotate;form;
StartupWMClass=morax
StartupNotify=true
EOF
}

# The launcher keeps the Chromium sandbox on: it never adds --no-sandbox. (The AppImage's own AppRun does that by
# itself when it thinks user namespaces are unavailable, so an unpacked install runs the program directly.)
launcher_script() {  # extracted(0|1)
  if (( $1 )); then
    cat <<EOF
#!/bin/sh
# Starts ${APP_NAME} from the unpacked AppImage. Written by the ${APP_NAME} installer.
APPDIR='$PREFIX/app'
export LD_LIBRARY_PATH="\$APPDIR/usr/lib\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec "\$APPDIR/morax" "\$@"
EOF
  else
    cat <<EOF
#!/bin/sh
# Starts ${APP_NAME}. Written by the ${APP_NAME} installer.
exec '$PREFIX/$APPIMAGE_NAME' "\$@"
EOF
  fi
}

apparmor_profile() {  # binary-path
  cat <<EOF
# Lets ${APP_NAME} (installed from the AppImage) use unprivileged user namespaces for its Chromium sandbox.
# Written by the ${APP_NAME} installer; removed by install.sh --uninstall.
abi <abi/4.0>,
include <tunables/global>

profile ${PROFILE_NAME} "$1" flags=(unconfined) {
  userns,

  include if exists <local/${PROFILE_NAME}>
}
EOF
}

# Paths go into a .desktop Exec line, a shell script and an AppArmor rule; keep them to plain characters.
check_prefix_path() {
  if [[ ! $PREFIX =~ ^/[A-Za-z0-9._/+@\ -]+$ ]]; then
    die "The install folder $PREFIX contains characters the installer can't safely use. Try --system."
  fi
}

# How the AppImage gets installed on this system. Asks about the AppArmor profile when it's needed, so it runs
# before the progress dialog. Sets EXTRACT, PROFILE and SUID.
appimage_decide() {  # scope
  local userns parser
  set_scope_paths "$1"
  check_prefix_path
  EXTRACT=0 PROFILE=0 SUID=0
  userns=$(userns_state)
  # Without libfuse2 the AppImage can't mount itself, so it is unpacked. With user namespaces restricted it is
  # unpacked too: the AppArmor profile needs a fixed path to the program, and a mounted AppImage has none.
  if ! have_libfuse2; then EXTRACT=1; fi
  case $userns in
    restricted)
      EXTRACT=1
      if (( OPT_SKIP_APPARMOR )); then :
      elif [[ $1 == system ]]; then PROFILE=1
      else
        # A profile that lets a program in your home folder use user namespaces would let anything running as you
        # swap that program and get them too. So profiles are only added for root-owned installs.
        die "On this system (Ubuntu 24.04 or later) ${APP_NAME}'s sandbox needs an AppArmor profile, and the installer only adds one for a program that root owns, not for one in your home folder. Install the .deb package (run the installer again and choose the system package), or install the AppImage for everyone with --system."
      fi ;;
    disabled)
      EXTRACT=1 SUID=1
      if [[ $1 == user ]]; then
        die "This system has no unprivileged user namespaces, so ${APP_NAME}'s sandbox needs a setuid helper owned by root, which can't live in your home folder. Install it for everyone instead (--system), or install the .deb package."
      fi ;;
  esac
  log "appimage: scope=$1 extract=$EXTRACT userns=$userns profile=$PROFILE suid=$SUID"
  (( PROFILE )) || return 0
  parser=$(find_tool apparmor_parser) || die "This system restricts user namespaces with AppArmor, but apparmor_parser is missing, so the installer can't allow ${APP_NAME}'s sandbox. Install the .deb package instead, or use --skip-apparmor and allow it yourself."
  apparmor_profile "$PREFIX/app/morax" >"$WORK/apparmor-profile"
  "$parser" --skip-kernel-load --skip-cache --debug "$WORK/apparmor-profile" >/dev/null 2>&1 \
    || die "This version of AppArmor doesn't accept the profile ${APP_NAME} needs (abi 4.0)."
  if (( OPT_YES )); then return 0; fi
  if ! ui_yesno "AppArmor" "This system (Ubuntu 24.04 or later) only lets a program use unprivileged user namespaces when an AppArmor profile allows it. ${APP_NAME}'s security sandbox, which comes from Chromium, needs them, and ${APP_NAME} won't start without its sandbox.

The installer can add a small profile that allows this for ${APP_NAME}'s program file only:
$PREFIX/app/morax

This needs your password once. Add the profile?" "Add the profile" "Cancel installation" yes; then
    ui_info "$APP_NAME" "Nothing was installed. You can install the .deb package instead (it brings its own profile), or run the installer again."
    exit 0
  fi
}

# Single-quoted $R is deliberate here and in run_steps: it expands later, inside root's script.
# shellcheck disable=SC2016
plan_install_appimage() {  # scope; after appimage_decide and prepare_files
  local size src from icons what
  set_scope_paths "$1"
  launcher_script "$EXTRACT" >"$WORK/launcher"
  desktop_entry "$PREFIX/morax" >"$WORK/$DESKTOP_ID"

  if [[ $WHO == root ]]; then
    # For everyone: root copies the AppImage into its own folder, checks it again, and unpacks it there, so
    # nothing in your home or temp folders is trusted after the password prompt. Small files go in as text.
    op_root_stage "$APP_FILE" app.AppImage "$APP_SHA"
    op_raw root 'chmod 700 "$R/app.AppImage"'
    if (( EXTRACT )); then
      op_raw root '(cd "$R" && ./app.AppImage --appimage-extract >/dev/null)'
    else
      op_raw root "(cd \"\$R\" && ./app.AppImage --appimage-extract 'usr/share/icons/*' >/dev/null)"
    fi
    op_root_text launcher "$(cat -- "$WORK/launcher")"
    op_root_text "$DESKTOP_ID" "$(cat -- "$WORK/$DESKTOP_ID")"
    from='"$R/squashfs-root"'
  else
    if (( EXTRACT )); then progress 50 "Unpacking the AppImage…"; else progress 50 "Reading the icons from the AppImage…"; fi
    if (( OPT_DRY_RUN )); then
      if (( EXTRACT )); then what=all; else what="the icons"; fi
      printf '[dry run] would unpack %s of %s into %s/squashfs-root\n' "$what" "$APP_FILE" "$WORK"
    else
      # The runtime inside the AppImage does the unpacking; a copy is made when the source can't be made executable.
      if ! chmod +x -- "$APP_FILE" 2>/dev/null; then
        cp -- "$APP_FILE" "$WORK/$APPIMAGE_NAME"; chmod +x -- "$WORK/$APPIMAGE_NAME"; APP_FILE="$WORK/$APPIMAGE_NAME"
      fi
      if (( EXTRACT )); then
        (cd -- "$WORK" && "$APP_FILE" --appimage-extract >>"$LOG" 2>&1) || die "Could not unpack the AppImage."
      else
        (cd -- "$WORK" && "$APP_FILE" --appimage-extract 'usr/share/icons/*' >>"$LOG" 2>&1) || die "Could not read the AppImage."
      fi
    fi
    from=$(printf '%q' "$WORK/squashfs-root") icons="$WORK/squashfs-root/usr/share/icons/hicolor"
  fi

  op "$WHO" mkdir -p -- "$PREFIX"
  if (( EXTRACT )); then
    op "$WHO" rm -rf -- "$PREFIX/app.new"
    op_raw "$WHO" "cp -R -- $from $(printf '%q' "$PREFIX/app.new")"
    op "$WHO" chmod -R u+rwX,go+rX,go-w -- "$PREFIX/app.new"
    op "$WHO" rm -rf -- "$PREFIX/app" "$PREFIX/$APPIMAGE_NAME"
    op "$WHO" mv -- "$PREFIX/app.new" "$PREFIX/app"
  elif [[ $WHO == root ]]; then
    op_raw root "install -m 755 -- \"\$R/app.AppImage\" $(printf '%q' "$PREFIX/$APPIMAGE_NAME")"
    op root rm -rf -- "$PREFIX/app"
  else
    op user install -m 755 -- "$APP_FILE" "$PREFIX/$APPIMAGE_NAME"
    op user rm -rf -- "$PREFIX/app"
  fi
  if [[ $WHO == root ]]; then
    op_raw root "install -m 755 -- \"\$R/launcher\" $(printf '%q' "$PREFIX/morax")"
    op root mkdir -p -- "$APPS_DIR"
    op_raw root "install -m 644 -- \"\$R/$DESKTOP_ID\" $(printf '%q' "$APPS_DIR/$DESKTOP_ID")"
  else
    op user install -m 755 -- "$WORK/launcher" "$PREFIX/morax"
    op user mkdir -p -- "$APPS_DIR"
    op user install -m 644 -- "$WORK/$DESKTOP_ID" "$APPS_DIR/$DESKTOP_ID"
  fi
  for size in "${ICON_SIZES[@]}"; do
    # For root the folder is "$R/..." and expands inside root's script; for you it is a quoted literal path.
    if [[ $WHO == root ]]; then src="\"\$R\"/squashfs-root/usr/share/icons/hicolor/${size}x${size}/apps/morax.png"
    else src=$(printf '%q' "$icons/${size}x${size}/apps/morax.png"); fi
    op_raw "$WHO" "if [ -f $src ]; then mkdir -p -- $(printf '%q' "$ICONS_DIR/${size}x${size}/apps") && install -m 644 -- $src $(printf '%q' "$ICONS_DIR/${size}x${size}/apps/morax.png"); fi"
  done
  # Previews of PDFs in file managers (morax.thumbnailer; the .deb has its own copy in /usr/share/thumbnailers).
  if [[ -f $THUMBNAILER_SRC ]]; then
    op "$WHO" mkdir -p -- "$THUMBNAILERS_DIR"
    if [[ $WHO == root ]]; then
      op_root_text morax.thumbnailer "$(cat -- "$THUMBNAILER_SRC")"
      op_raw root "install -m 644 -- \"\$R/morax.thumbnailer\" $(printf '%q' "$THUMBNAILERS_DIR/morax.thumbnailer")"
    else
      op user install -m 644 -- "$THUMBNAILER_SRC" "$THUMBNAILERS_DIR/morax.thumbnailer"
    fi
  else
    log "no morax.thumbnailer next to the installer, so no PDF previews in file managers"
  fi
  if [[ ! -e $BIN_LINK && ! -L $BIN_LINK ]] || [[ $(readlink -- "$BIN_LINK" 2>/dev/null || true) == "$PREFIX/morax" ]]; then
    op "$WHO" mkdir -p -- "$(dirname -- "$BIN_LINK")"
    op "$WHO" ln -sfn -- "$PREFIX/morax" "$BIN_LINK"
  fi
  op_raw "$WHO" "update-desktop-database -q $(printf '%q' "$APPS_DIR") 2>/dev/null || true"
  op_raw "$WHO" "touch $(printf '%q' "$ICONS_DIR"); gtk-update-icon-cache -q -t -f $(printf '%q' "$ICONS_DIR") 2>/dev/null || true"
  if (( PROFILE )); then
    op_root_text apparmor-profile "$(cat -- "$WORK/apparmor-profile")"
    op_raw root "install -m 644 -- \"\$R/apparmor-profile\" $(printf '%q' "$PROFILE_FILE")"
    op root apparmor_parser -r -W "$PROFILE_FILE"
  fi
  if (( SUID )); then
    # No unprivileged user namespaces at all: Chromium falls back to its setuid sandbox helper. Only in a tree
    # root unpacked (appimage_decide refuses this for a home-folder install), and never through a symlink.
    op_raw root "p=$(printf '%q' "$PREFIX/app/chrome-sandbox"); if [ -f \"\$p\" ] && [ ! -L \"\$p\" ]; then chown root:root -- \"\$p\" && chmod 4755 -- \"\$p\"; else echo 'chrome-sandbox is missing or a link' >&2; exit 3; fi"
  fi
  EXEC_PATH="$PREFIX/morax"
}

# ---------- uninstall (also used to replace an install of the other kind) ----------

plan_remove_appimage() {  # scope
  local size
  set_scope_paths "$1"
  op "$WHO" rm -rf -- "$PREFIX"
  op "$WHO" rm -f -- "$APPS_DIR/$DESKTOP_ID"
  for size in "${ICON_SIZES[@]}"; do
    op "$WHO" rm -f -- "$ICONS_DIR/${size}x${size}/apps/morax.png"
    # The size folders go too, if nothing else is in them.
    op_raw "$WHO" "rmdir -- $(printf '%q %q' "$ICONS_DIR/${size}x${size}/apps" "$ICONS_DIR/${size}x${size}") 2>/dev/null || true"
  done
  op "$WHO" rm -f -- "$THUMBNAILERS_DIR/morax.thumbnailer"
  op_raw "$WHO" "rmdir -- $(printf '%q' "$THUMBNAILERS_DIR") 2>/dev/null || true"
  if [[ $1 == user ]]; then op_raw user "rmdir -- $(printf '%q' "$HOME/.local/opt") 2>/dev/null || true"; fi
  if [[ -L $BIN_LINK && $(readlink -- "$BIN_LINK") == "$PREFIX/morax" ]]; then op "$WHO" rm -f -- "$BIN_LINK"; fi
  op_raw "$WHO" "update-desktop-database -q $(printf '%q' "$APPS_DIR") 2>/dev/null || true"
  op_raw "$WHO" "gtk-update-icon-cache -q -t -f $(printf '%q' "$ICONS_DIR") 2>/dev/null || true"
  if [[ -e $PROFILE_FILE ]]; then
    op_raw root "apparmor_parser -R $(printf '%q' "$PROFILE_FILE") 2>/dev/null || true"
    op root rm -f -- "$PROFILE_FILE"
  fi
}

# Inkwell PDF, this app's name up to 1.4.0: whatever kind of install of it is here goes, as Morax replaces it (its
# .deb, its AppImage in your home folder or in /opt, with their menu entries, icons, thumbnailers, commands and
# AppArmor profiles, as its own uninstall removed them). Where it was the default PDF app, Morax becomes it; where it
# had a desktop shortcut, Morax gets one. Its settings move over when Morax first starts (electron/migrate.js).
readonly OLD_ID=inkwell-pdf OLD_DESKTOP=inkwell-pdf.desktop
plan_remove_inkwell() {
  local scope prefix apps icons bin thumbs profile who size sc
  for scope in user system; do
    if [[ $scope == user ]]; then
      prefix="$HOME/.local/opt/$OLD_ID" apps="$DATA_HOME/applications" icons="$DATA_HOME/icons/hicolor"
      bin="$HOME/.local/bin/$OLD_ID" thumbs="$DATA_HOME/thumbnailers" profile="/etc/apparmor.d/$OLD_ID-appimage-$(user_tag)" who=user
    else
      prefix="/opt/$OLD_ID" apps=/usr/local/share/applications icons=/usr/local/share/icons/hicolor
      bin="/usr/local/bin/$OLD_ID" thumbs=/usr/local/share/thumbnailers profile="/etc/apparmor.d/$OLD_ID-appimage" who=root
    fi
    [[ -e $prefix || -e "$apps/$OLD_DESKTOP" ]] || continue
    FOUND+=("Inkwell PDF (the AppImage install in $prefix)")
    op "$who" rm -rf -- "$prefix"
    op "$who" rm -f -- "$apps/$OLD_DESKTOP" "$thumbs/$OLD_ID.thumbnailer"
    for size in "${ICON_SIZES[@]}"; do op "$who" rm -f -- "$icons/${size}x${size}/apps/$OLD_ID.png"; done
    if [[ -L $bin && $(readlink -- "$bin") == "$prefix/$OLD_ID" ]]; then op "$who" rm -f -- "$bin"; fi
    if [[ -e $profile ]]; then
      op_raw root "apparmor_parser -R $(printf '%q' "$profile") 2>/dev/null || true"
      op root rm -f -- "$profile"
    fi
  done
  if have dpkg-query && dpkg-query -W -f='${Status}' "$OLD_ID" 2>/dev/null | grep -q 'install ok installed'; then
    FOUND+=("Inkwell PDF (the $OLD_ID package)"); op_raw root "export DEBIAN_FRONTEND=noninteractive"; op root apt-get remove -y "$OLD_ID"
  fi
  # (its desktop shortcut, from its installer's own record, and that installer's record)
  sc=$(awk -F= '$1 == "desktop_shortcut" { sub(/^[^=]*=/, ""); print; exit }' "$DATA_HOME/$OLD_ID-installer/state" 2>/dev/null || true)
  if [[ -n $sc && $(basename -- "$sc") == "$OLD_DESKTOP" && -f $sc && ! -L $sc ]]; then op user rm -f -- "$sc"; OPT_SHORTCUT=1; fi
  if [[ -d "$DATA_HOME/$OLD_ID-installer" ]]; then op user rm -rf -- "$DATA_HOME/$OLD_ID-installer"; fi
  if [[ $OPT_DEFAULT == ask ]] && have xdg-mime && [[ $(xdg-mime query default application/pdf 2>/dev/null) == "$OLD_DESKTOP" ]]; then OPT_DEFAULT=yes; fi
  return 0
}

# What is installed now, as words for the wizard, and the steps to remove it.
plan_remove_all() {  # except-kind (deb | user | system | "")
  local except=$1
  FOUND=()
  plan_remove_inkwell
  if [[ $except != user && -e "$HOME/.local/opt/morax" ]]; then
    FOUND+=("the AppImage install in $HOME/.local/opt/morax"); plan_remove_appimage user
  fi
  if [[ $except != system && -e /opt/morax ]]; then
    FOUND+=("the AppImage install in /opt/morax"); plan_remove_appimage system
  fi
  if [[ $except != deb ]] && have dpkg-query && deb_installed; then
    FOUND+=("the $PKG package"); op_raw root "export DEBIAN_FRONTEND=noninteractive"; op root apt-get remove -y "$PKG"
  fi
}

# The install there is now: deb | system | user (the AppImage in /opt or in your home folder), or nothing. When there
# are several, the one the state file records.
installed_kind() {
  local -a kinds=()
  local k last
  if have dpkg-query && deb_installed; then kinds+=(deb); fi
  if [[ -e /opt/morax ]]; then kinds+=(system); fi
  if [[ -e "$HOME/.local/opt/morax" ]]; then kinds+=(user); fi
  (( ${#kinds[@]} )) || return 0
  case "$(state_get mode)/$(state_get scope)" in
    deb/*) last=deb ;;
    appimage/system) last=system ;;
    appimage/user) last=user ;;
    *) last="" ;;
  esac
  for k in "${kinds[@]}"; do
    if [[ $k == "$last" ]]; then printf '%s\n' "$k"; return 0; fi
  done
  printf '%s\n' "${kinds[0]}"
}

state_get() {  # key -> value from the state file (a plain key=value file; never sourced)
  [[ -f $STATE_FILE ]] || return 0
  awk -F= -v k="$1" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' "$STATE_FILE"
}

write_state() {  # key=value...
  if (( OPT_DRY_RUN )); then printf '[dry run] would record in %s: %s\n' "$STATE_FILE" "$*"; return; fi
  mkdir -p -- "$STATE_DIR"
  printf '%s\n' "$@" >"$STATE_FILE"
}

# The app that opens PDF files now, as a desktop file name. GIO's answer comes first: it is the one the desktop goes
# by. xdg-mime 1.2 is only the fallback: it skips an entry whose Exec line starts with a quoted path that has a space
# in it, as the .deb's "/opt/Morax/morax" does, and names the next app instead.
default_pdf_app() {
  local out
  if have gio && out=$(LC_ALL=C gio mime application/pdf 2>/dev/null); then
    out=${out%%$'\n'*}
    if [[ $out == 'Default application for '*': '* ]]; then printf '%s\n' "${out##*: }"; fi
    return 0
  fi
  if have xdg-mime; then xdg-mime query default application/pdf 2>/dev/null || true; fi
}

# Puts back the PDF app that was the default before, or drops Morax from mimeapps.list.
restore_default_viewer() {
  local prev current conf
  have xdg-mime || return 0
  current=$(default_pdf_app)
  [[ $current == "$DESKTOP_ID" ]] || return 0
  prev=$(state_get previous_default)
  if (( OPT_DRY_RUN )); then printf '[dry run] would set the default PDF app back to %s\n' "${prev:-the system default}"; return; fi
  if [[ -n $prev && $prev != "$DESKTOP_ID" ]]; then
    xdg-mime default "$prev" application/pdf 2>/dev/null || true
  else
    conf="${XDG_CONFIG_HOME:-$HOME/.config}/mimeapps.list"
    if [[ -f $conf ]]; then
      sed -i -e '/^application\/pdf=/ s/morax\.desktop;\{0,1\}//g' -e '/^application\/pdf=$/d' -- "$conf"
    fi
  fi
}

# The desktop folder, if there is one (xdg-user-dir answers with the home folder when none is set).
desktop_dir() {
  local d=""
  if have xdg-user-dir; then d=$(xdg-user-dir DESKTOP 2>/dev/null || true); fi
  if [[ -z $d || $d == "$HOME" || ! -d $d ]]; then d="$HOME/Desktop"; fi
  if [[ -d $d ]]; then printf '%s\n' "$d"; else return 1; fi
}

# A copy of the menu entry on the desktop. It is made executable and marked trusted, which GNOME's desktop icons
# need before they start an app from a launcher. Sets SHORTCUT.
add_desktop_shortcut() {  # menu-entry-file
  local dir dest
  if ! dir=$(desktop_dir); then log "no desktop folder, so no shortcut"; return 0; fi
  dest="$dir/$DESKTOP_ID"
  if (( OPT_DRY_RUN )); then printf '[dry run] would copy %s to %s\n' "$1" "$dest"; return 0; fi
  if [[ ! -f $1 ]]; then log "no menu entry at $1, so no shortcut"; return 0; fi
  if ! install -m 755 -- "$1" "$dest" 2>>"$LOG"; then log "could not write $dest"; return 0; fi
  if have gio; then gio set -t string "$dest" metadata::trusted true >>"$LOG" 2>&1 || true; fi
  SHORTCUT=$dest
}

# The shortcut add_desktop_shortcut made, from the state file, if it is still there and still ours.
our_shortcut() {
  local sc
  sc=$(state_get desktop_shortcut)
  if [[ -n $sc && $(basename -- "$sc") == "$DESKTOP_ID" && -f $sc && ! -L $sc ]] && grep -qx "Name=${APP_NAME}" -- "$sc"; then
    printf '%s\n' "$sc"
  else
    return 1
  fi
}

has_shortcut() { our_shortcut >/dev/null; }

uninstall() {
  local sc
  ui_init
  WORK=$(mktemp -d "$(tmp_base)/morax-uninstall.XXXXXX")
  LOG="$WORK/uninstall.log"
  plan_remove_all ""
  if sc=$(our_shortcut); then FOUND+=("the shortcut on your desktop"); op user rm -f -- "$sc"; fi
  if (( ! ${#FOUND[@]} )) && [[ ! -d $STATE_DIR ]]; then
    ui_info "$APP_NAME" "${APP_NAME} isn't installed by this installer, so there is nothing to remove."
    exit 0
  fi
  if (( ${#FOUND[@]} )); then
    ui_yesno "Uninstall ${APP_NAME}" "This removes:
$(printf -- '- %s\n' "${FOUND[@]}")
Your saved signatures and recent files (in ~/.config/Morax) are kept." "Uninstall" "Cancel" yes || exit 0
  fi
  if (( ${#ROOT_OPS[@]} )) && (( ! OPT_DRY_RUN )); then pick_root_tool; fi
  restore_default_viewer
  op user rm -rf -- "$STATE_DIR"
  progress_start "Uninstalling ${APP_NAME}"
  progress 30 "Removing ${APP_NAME}…"
  run_steps
  progress_end
  if (( OPT_DRY_RUN )); then printf '\n[dry run] nothing was changed.\n'; exit 0; fi
  ui_info "$APP_NAME" "${APP_NAME} has been removed. Your settings, saved signatures and recent files are still in ~/.config/Morax; delete that folder too if you want them gone."
}

# ---------- install ----------

launch() {
  [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] || return 0
  if have setsid; then setsid -f "$EXEC_PATH" >/dev/null 2>&1 </dev/null || true
  else nohup "$EXEC_PATH" >/dev/null 2>&1 </dev/null & disown; fi
}

install_app() {
  local arch scope="" choice summary prev except needs_root=0 make_default=0 origin current def
  ui_init
  arch=$(uname -m)
  [[ $arch == x86_64 ]] || die "${APP_NAME} is built for 64-bit Intel and AMD processors (x86_64); this computer is $arch."
  WORK=$(mktemp -d "$(tmp_base)/morax-install.XXXXXX")
  chmod 755 -- "$WORK"
  LOG="$WORK/install.log"
  if (( EUID == 0 )); then OPT_SYSTEM=1; fi   # root has no home-folder install to make

  # 1. Welcome.
  if [[ -n $PAYLOAD_DIR ]]; then origin="from this setup file"; else origin="from a local build or the latest release on GitHub"; fi
  if [[ $UI != none ]]; then
    ui_info "Install ${APP_NAME}" "Welcome. This installs ${APP_NAME}, a PDF reader and editor: read PDFs, fill in forms, comment, mark up and sign. Everything stays on this computer.

The app comes ${origin}."
  fi

  # 2. The install mode: from the options, or asked.
  if (( OPT_APPIMAGE )); then
    MODE=appimage; if (( OPT_SYSTEM )); then scope=system; else scope=user; fi
  elif is_apt_system && (( OPT_SYSTEM || OPT_YES )); then
    MODE=deb scope=system
  elif (( OPT_SYSTEM )); then
    MODE=appimage scope=system
  elif (( OPT_YES )); then
    MODE=appimage scope=user
  else
    # Offered first: the kind of install there is now, if any.
    current=$(installed_kind)
    if is_apt_system; then
      case $current in user|system) def=$current ;; *) def=deb ;; esac
      choice=$(ui_choose "Install ${APP_NAME}" "How do you want to install it?" "$def" \
        deb "For everyone, as a system package (.deb). Recommended; needs your password" \
        user "Just for me: the AppImage in my home folder, no password" \
        system "For everyone: the AppImage in /opt; needs your password") || exit 0
    else
      if [[ $current == system ]]; then def=system; else def=user; fi
      choice=$(ui_choose "Install ${APP_NAME}" "How do you want to install it?" "$def" \
        user "Just for me: in my home folder, no password needed" \
        system "For everyone on this computer: in /opt; needs your password") || exit 0
    fi
    case $choice in
      deb) MODE=deb scope=system ;;
      user) MODE=appimage scope=user ;;
      system) MODE=appimage scope=system ;;
      *) exit 0 ;;
    esac
  fi
  choose_source
  if [[ $MODE == deb ]]; then except=deb; else except=$scope; fi
  plan_remove_all "$except"   # an install of another kind is replaced, not left next to this one
  if [[ $MODE == appimage ]]; then appimage_decide "$scope"; fi
  if [[ $MODE == deb || $scope == system ]] || (( ${#ROOT_OPS[@]} || ${PROFILE:-0} || ${SUID:-0} )); then needs_root=1; fi

  # 3. Confirm.
  case "$MODE/$scope" in
    deb/system) summary="${APP_NAME} will be installed as a system package for everyone (apt puts it in /opt/Morax)." ;;
    appimage/user) summary="${APP_NAME} will be installed just for you, in $HOME/.local/opt/morax." ;;
    appimage/system) summary="${APP_NAME} will be installed for everyone, in /opt/morax." ;;
  esac
  summary+=$'\n\n'"It comes $(source_text)."
  if (( ${#FOUND[@]} )); then summary+=$'\n\n'"This replaces $(printf '%s; ' "${FOUND[@]}" | sed 's/; $//')."; fi
  if [[ $MODE == deb && $(userns_state) == restricted ]]; then
    summary+=$'\n\n'"The package adds its own AppArmor profile, so the app can use its sandbox on this system."
  fi
  if (( ${PROFILE:-0} )); then summary+=$'\n\n'"An AppArmor profile for ${APP_NAME} is added to /etc/apparmor.d."; fi
  if (( needs_root )); then summary+=$'\n\n'"You will be asked for your password once."; fi
  if [[ $UI == none ]]; then printf '%s\n' "$summary"
  elif ! ui_yesno "Ready to install" "$summary" "Install" "Cancel" yes; then exit 0; fi

  # 4. Progress.
  if (( needs_root && ! OPT_DRY_RUN )); then pick_root_tool; fi
  progress_start "Installing ${APP_NAME}"
  prepare_files
  if [[ $MODE == deb ]]; then
    progress 60 "Installing the package with apt…"
    plan_install_deb
    EXEC_PATH="/opt/Morax/morax"
  else
    plan_install_appimage "$scope"
    progress 70 "Copying ${APP_NAME} into place…"
  fi
  run_steps
  progress 95 "Finishing…"
  progress_end

  # The default PDF app, asked once (the answer offered first is the one given last time).
  prev=$(default_pdf_app)
  # (Inkwell PDF as the default is Morax's own place, not an app to give it back to on uninstall)
  if [[ $prev == "$OLD_DESKTOP" ]]; then prev=$(awk -F= '$1 == "previous_default" { sub(/^[^=]*=/, ""); print; exit }' "$DATA_HOME/$OLD_ID-installer/state" 2>/dev/null || true); OPT_DEFAULT=yes; fi
  if [[ $prev == "$DESKTOP_ID" ]]; then
    make_default=1 prev=$(state_get previous_default)
  elif (( EUID != 0 )) && have xdg-mime; then
    if [[ $(state_get default_viewer) == 1 ]]; then def=yes; else def=no; fi
    case $OPT_DEFAULT in
      yes) make_default=1 ;;
      ask)
        if [[ $UI != none ]] && ui_yesno "Default PDF app" "Open PDF files with ${APP_NAME} from now on?${prev:+ (Now they open with ${prev%.desktop}.)}" "Make it the default" "Not now" "$def"; then
          make_default=1
        fi ;;
    esac
    if (( make_default )); then
      if (( OPT_DRY_RUN )); then printf '[dry run] would run: xdg-mime default %s application/pdf\n' "$DESKTOP_ID"
      else xdg-mime default "$DESKTOP_ID" application/pdf || true; fi
    fi
  fi
  # A desktop shortcut, when asked for; one made by an earlier install is kept and remembered.
  SHORTCUT=$(our_shortcut || true)
  if (( OPT_SHORTCUT && EUID != 0 )); then
    if [[ $MODE == deb ]]; then add_desktop_shortcut "/usr/share/applications/$DESKTOP_ID"
    else add_desktop_shortcut "$APPS_DIR/$DESKTOP_ID"; fi
  fi
  write_state "mode=$MODE" "scope=$scope" "default_viewer=$make_default" "previous_default=$prev" \
    "apparmor_profile=${PROFILE:-0}" "desktop_shortcut=$SHORTCUT"
  if (( OPT_DRY_RUN )); then printf '\n[dry run] nothing was changed.\n'; exit 0; fi

  # 5. Done.
  if (( OPT_MACHINE )); then printf 'INSTALLED %s\n' "$EXEC_PATH"; exit 0; fi
  if [[ $UI == none ]]; then
    printf '%s is installed. Start it from your apps menu, or run: %s\n' "$APP_NAME" "$EXEC_PATH"
  elif ui_yesno "${APP_NAME} is installed" "${APP_NAME} is installed. You'll find it in your apps menu.

To remove it later, run this installer with --uninstall." "Open ${APP_NAME}" "Close" yes; then
    launch
  fi
}

# ---------- the graphical wizard (wizard.py) ----------

one_if() { if "$@"; then echo 1; else echo 0; fi; }

# What wizard.py needs to know to offer only what works here, as key=value lines.
probe() {
  local version="" deb kind=deb userns user_ok=1
  if [[ -n $PAYLOAD_DIR ]] && deb=$(newest_deb_in "$PAYLOAD_DIR"); then
    version=${deb#morax_}; version=${version%_amd64.deb}
  elif is_repo; then
    version=$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$REPO_ROOT/package.json" | head -n 1)
  fi
  if (( OPT_APPIMAGE )) || ! is_apt_system; then kind=appimage; fi
  userns=$(userns_state)
  # The same limits appimage_decide applies to an install in your home folder.
  case $userns in
    restricted) if (( ! OPT_SKIP_APPARMOR )); then user_ok=0; fi ;;
    disabled) user_ok=0 ;;
  esac
  # installed, state_default_viewer and shortcut describe the install there is now, so the wizard can offer the same
  # choices again.
  printf '%s\n' "version=$version" "system_kind=$kind" "userns=$userns" "user_scope=$user_ok" \
    "pkexec=$(one_if have pkexec)" "root=$(( EUID == 0 ))" "pdftoppm=$(one_if have pdftoppm)" \
    "default_pdf_app=$(default_pdf_app)" "dry_run=$OPT_DRY_RUN" "installed=$(installed_kind)" \
    "state_default_viewer=$(state_get default_viewer)" "shortcut=$(one_if has_shortcut)"
}

# On a desktop with Python's GTK bindings, wizard.py asks the questions in a setup window and then runs this script
# again with --machine-progress and the answers. It exits with 3 when it can't open a window; then the zenity,
# whiptail or plain wizard takes over. The system's python3 is preferred: that is where the GTK bindings live.
gui_wizard() {
  local py status=0
  if (( OPT_YES || OPT_NO_GUI )) || [[ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" || ! -f "$SCRIPT_DIR/wizard.py" ]]; then return 0; fi
  if [[ -x /usr/bin/python3 ]]; then py=/usr/bin/python3; elif have python3; then py=$(command -v python3); else return 0; fi
  "$py" -I "$SCRIPT_DIR/wizard.py" "${ORIG_ARGS[@]}" || status=$?
  if (( status == 3 )); then return 0; fi
  exit "$status"
}

# ---------- main ----------

while (( $# )); do
  case $1 in
    -y|--yes) OPT_YES=1 ;;
    --uninstall) OPT_UNINSTALL=1 ;;
    --from-source) OPT_FROM_SOURCE=1 ;;
    --system) OPT_SYSTEM=1 ;;
    --appimage) OPT_APPIMAGE=1 ;;
    --dry-run) OPT_DRY_RUN=1 ;;
    --default-viewer) OPT_DEFAULT=yes ;;
    --no-default-viewer) OPT_DEFAULT=no ;;
    --skip-apparmor) OPT_SKIP_APPARMOR=1 ;;
    --desktop-shortcut) OPT_SHORTCUT=1 ;;
    --no-gui) OPT_NO_GUI=1 ;;
    --machine-progress) OPT_MACHINE=1 OPT_YES=1 ;;   # internal: wizard.py's install run
    --probe) OPT_PROBE=1 ;;                          # internal: wizard.py's questions
    --payload-dir)   # internal: the folder the .run unpacked itself into
      [[ $# -ge 2 ]] || { printf -- '--payload-dir needs a folder\n' >&2; exit 2; }
      if ! private_dir "$2" || [[ ! -f "$2/.morax-payload" ]]; then
        printf 'Refusing the payload folder %s: it must be yours, not writable by others, and made by the setup file.\n' "$2" >&2
        exit 2
      fi
      PAYLOAD_DIR=$2; shift ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

if (( OPT_PROBE )); then probe
elif (( OPT_UNINSTALL )); then uninstall
else gui_wizard; install_app; fi
