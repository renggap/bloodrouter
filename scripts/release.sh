#!/usr/bin/env bash
# Cut a GitHub release with the prebuilt binary the installer and the in-app updater consume.
# Usage: scripts/release.sh v0.1.4 ["notes"]   (needs: blood 0.0.28 on PATH, gh auth)
# Publishes: bloodrouter-linux-x86_64, SHA256SUMS ("<hex>  bloodrouter-linux-x86_64").
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=${1:?usage: scripts/release.sh vX.Y.Z ["notes"]}
PKG=$(sed -n 's/.*version:[[:space:]]*"\([^"]*\)".*/\1/p' package.blood | head -1)
CODE=$(sed -n 's/^pub const VERSION: str = "\([^"]*\)"/\1/p' update.blood)
[ "$PKG" = "$CODE" ] || { echo "update.blood VERSION=$CODE but package.blood=$PKG; bump both"; exit 1; }
[ "v$PKG" = "$TAG" ] || { echo "package.blood says $PKG, got $TAG"; exit 1; }
git diff --quiet || { echo "working tree dirty; commit first"; exit 1; }

OUT=$(mktemp -d); trap 'rm -rf "$OUT"' EXIT
echo "building $TAG"
blood build -o "$OUT/bloodrouter-linux-x86_64"
(cd "$OUT" && sha256sum bloodrouter-linux-x86_64 > SHA256SUMS)

NOTES=${2:-$(git log --no-merges --format='- %s' "$(git describe --tags --abbrev=0 2>/dev/null || echo HEAD)"..HEAD)}
gh release create "$TAG" "$OUT/bloodrouter-linux-x86_64" "$OUT/SHA256SUMS" --title "$TAG" --notes "$NOTES"
echo "released $TAG"
