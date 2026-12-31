#!/bin/sh
# bloodrouter installer. Usage:
#   curl -fsSL https://raw.githubusercontent.com/renggap/bloodrouter/main/install.sh | sudo sh
# Optional: VERSION=v0.1.2 (default: latest GitHub release), PREFIX=/usr/local (bin dir).
# Installs the prebuilt binary + systemd unit, starts it, prints the dashboard URL.
set -eu

REPO=renggap/bloodrouter
PREFIX=${PREFIX:-/usr/local}
STATE=${STATE:-/var/lib/bloodrouter}

log() { printf '\033[32m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run as root (sudo sh install.sh)"
command -v curl >/dev/null || die "curl is required"
command -v sha256sum >/dev/null || die "sha256sum is required"
command -v systemctl >/dev/null || die "systemd is required (no systemd? install the binary manually: README)"

case "$(uname -m)" in
  x86_64)  ARCH=linux-x86_64 ;;
  aarch64) ARCH=linux-arm64 ;;   # ponytail: only published when a cross build is set up; download fails with a clear message
  *) die "unsupported architecture: $(uname -m)" ;;
esac

if [ -z "${VERSION:-}" ]; then
  log "looking up latest release"
  VERSION=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
  [ -n "$VERSION" ] || die "could not determine latest release; set VERSION=vX.Y.Z"
fi
[ "${VERSION#v}" = "$VERSION" ] && VERSION="v$VERSION"
BASE="https://github.com/$REPO/releases/download/$VERSION"

log "downloading bloodrouter $VERSION ($ARCH)"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
curl -fsSL "$BASE/bloodrouter-$ARCH" -o "$TMP/bloodrouter" || die "download failed: $BASE/bloodrouter-$ARCH"
curl -fsSL "$BASE/SHA256SUMS" -o "$TMP/SHA256SUMS" || die "download failed: $BASE/SHA256SUMS"

log "verifying checksum"
want=$(grep -E "[[:space:]/]bloodrouter-$ARCH\$" "$TMP/SHA256SUMS" | cut -d' ' -f1)
[ -n "$want" ] || die "no checksum for bloodrouter-$ARCH in SHA256SUMS"
got=$(sha256sum "$TMP/bloodrouter" | cut -d' ' -f1)
[ "$want" = "$got" ] || die "checksum mismatch (want $want, got $got)"

log "installing to $PREFIX/bin/bloodrouter"
install -m 0755 "$TMP/bloodrouter" "$PREFIX/bin/bloodrouter"
mkdir -p "$STATE/data"

log "writing systemd unit"
cat > /etc/systemd/system/bloodrouter.service <<EOF
[Unit]
Description=bloodrouter AI gateway
After=network-online.target
Wants=network-online.target

[Service]
WorkingDirectory=$STATE
ExecStart=$PREFIX/bin/bloodrouter
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now bloodrouter >/dev/null 2>&1 || true
systemctl restart bloodrouter

log "waiting for :20130"
for _ in $(seq 1 30); do
  curl -fsS -m 2 http://127.0.0.1:20130/api/ready >/dev/null 2>&1 && break
  sleep 0.5
done
curl -fsS -m 2 http://127.0.0.1:20130/api/ready >/dev/null 2>&1 || die "service did not come up; check: journalctl -u bloodrouter"

IP=$(hostname -I 2>/dev/null | cut -d' ' -f1)
printf '\nbloodrouter %s is running.\n  dashboard  http://%s:20130   (set the password on first visit)\n  logs       journalctl -u bloodrouter -f\n  data       %s/data/bloodrouter.db\n' "$VERSION" "${IP:-127.0.0.1}" "$STATE"
