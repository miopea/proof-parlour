#!/bin/sh
# Install The Proof Parlour @VERSION@ for the current user on Ubuntu 24.04, also under WSL 2.
#
#   sh install.sh [--from FOLDER] [--yes] [--no-path] [--allow-untested]
#
# --from FOLDER     use release files you already have, instead of downloading them
# --yes             also run the administrator step for browser libraries without asking
# --no-path         do not add the command to your PATH
# --allow-untested  try a Linux release that has not been tested
#
# PROOF_PREFIX=/full/path installs somewhere other than ~/.local.
set -eu
umask 077
VERSION='@VERSION@'
PUBLIC_KEY='@PUBLIC_KEY@'
# Empty in a private test version: it has no download address and needs --from.
DOWNLOAD='@DOWNLOAD@'

say() { printf '%s\n' "$*" >&2; }
fail() { say ""; say "$*"; exit 1; }

main() {
  from= yes= path= untested=
  while [ $# -gt 0 ]; do
    case $1 in
      --from) [ $# -gt 1 ] || fail "Give a folder after --from."; from=$2; shift ;;
      --yes) yes=--yes ;;
      --no-path) path=--no-path ;;
      --allow-untested) untested=1 ;;
      -h|--help) say "sh install.sh [--from FOLDER] [--yes] [--no-path] [--allow-untested]"; exit 0 ;;
      *) fail "Unknown option $1" ;;
    esac
    shift
  done

  [ "$(uname -s)" = Linux ] || fail "This installer is for Linux. On Windows, use Ubuntu under WSL 2. macOS is not supported yet."
  case $(uname -m) in
    x86_64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) fail "This processor is not supported: $(uname -m). There are packages for x86-64 and ARM64." ;;
  esac
  case $(uname -r) in
    *-Microsoft) fail "This is WSL 1. In PowerShell run: wsl --set-version Ubuntu-24.04 2" ;;
  esac
  [ -z "${SUDO_USER:-}" ] || fail "Run this as yourself, without sudo. It asks before any administrator step."
  system=$(. /etc/os-release 2>/dev/null && printf '%s %s' "${ID:-}" "${VERSION_ID:-}") || system=
  if [ "$system" != "ubuntu 24.04" ] && [ -z "$untested" ]; then
    fail "This is ${system:-an unknown system}. The tested system is Ubuntu 24.04. To try anyway, add --allow-untested."
  fi
  needed=
  for tool in openssl tar gzip sha256sum; do
    command -v $tool >/dev/null 2>&1 || needed="$needed $tool"
  done
  if [ -z "$from" ]; then command -v curl >/dev/null 2>&1 || needed="$needed curl"; fi
  [ -z "$needed" ] || fail "These tools are missing:$needed. Install them with: sudo apt install -y$needed"

  prefix=${PROOF_PREFIX:-$HOME/.local}
  case $prefix in /*) ;; *) fail "PROOF_PREFIX must be a full path." ;; esac
  base=$prefix/share/proofparlour
  mkdir -p "$base"
  free=$(df -Pk "$base" | awk 'NR==2 {print $4}')
  [ "$free" -gt 2000000 ] || fail "About 2 GB of free disk space is needed in $base."

  if [ -n "$from" ]; then
    from=$(cd "$from" 2>/dev/null && pwd) || fail "The folder after --from does not exist."
  elif [ -z "$DOWNLOAD" ]; then
    fail "This is a private test version with no download address. Run it with --from and the folder that holds its files."
  fi

  package=proofparlour-$VERSION-linux-$arch.tar.gz
  stage=$(mktemp -d "$base/.staging-XXXXXXXX")
  trap 'rm -rf "${stage:?}/"' EXIT
  trap 'exit 130' INT TERM HUP
  get() {
    if [ -n "$from" ]; then
      [ -f "$from/$1" ] || fail "$1 is not in $from."
      cp "$from/$1" "$stage/$1"
    else
      curl -fL --proto '=https' --retry 3 --progress-bar -o "$stage/$1" "$DOWNLOAD/$1" ||
        fail "Could not download $1. Check your connection and run the installer again."
    fi
  }

  say "Installing The Proof Parlour $VERSION for $arch"
  say "1/4 Checking the release signature"
  get release-manifest.json
  get release-manifest.json.sig
  { echo '-----BEGIN PUBLIC KEY-----'; echo "$PUBLIC_KEY"; echo '-----END PUBLIC KEY-----'; } >"$stage/key"
  openssl pkeyutl -verify -pubin -inkey "$stage/key" -rawin -in "$stage/release-manifest.json" \
    -sigfile "$stage/release-manifest.json.sig" >/dev/null 2>&1 ||
    fail "The release signature does not match. Nothing was installed. Download the files again."
  # The signed text is written one package to a line, so no JSON tool is needed here.
  sum=$(sed -n "s/^.*\"name\":\"$package\",\"sha256\":\"\([a-f0-9]\{64\}\)\".*$/\1/p" "$stage/release-manifest.json")
  [ -n "$sum" ] || fail "This release has no package for $arch."

  say "2/4 Getting $package"
  get "$package"
  printf '%s  %s\n' "$sum" "$stage/$package" | sha256sum -c --status ||
    fail "The checksum of $package does not match. Nothing was installed. Download it again."

  say "3/4 Unpacking"
  tar -xzf "$stage/$package" -C "$stage" --no-same-owner
  rm -f "${stage:?}/${package:?}"

  say "4/4 Setting up the browser and your workspace"
  offer=
  if [ -z "$yes" ] && [ -t 2 ]; then offer=--offer; fi
  unset NODE_OPTIONS
  "$stage/proofparlour/runtime/bin/node" "$stage/proofparlour/manage.mjs" install --prefix "$prefix" $yes $path $offer
}

# Nothing runs until the whole file has arrived.
main "$@"
