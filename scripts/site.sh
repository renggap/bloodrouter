#!/usr/bin/env bash
# Marketing site (site/) built with blood-web. Usage: scripts/site.sh build|preview|shots|verify|audit|test|deploy
# build  -> target/site-dist (static, 0 B WASM). preview -> http://127.0.0.1:20997 (target/site-serve, built from site/serve.blood). deploy -> Cloudflare Pages
# project `bloodrouter` (production branch main). Never touches ./bloodrouter or the systemd service.
# verify -> links, theme, tabs, copy, SEO. audit -> UI checklists: contrast, targets, overflow, focus, mobile.
# Every tool is a Blood program in site/ (cdp.blood drives headless chrome over the DevTools protocol).
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PATH:$HOME/.blood/bin"
OUT=target/site-dist
cmd=${1:-build}
case "$cmd" in
  build)
    blood build site.main -o target/site-build
    ./target/site-build "$OUT"
    ;;
  preview)
    [ -f "$OUT/index.html" ] || "$0" build
    (cd site && blood build serve_preview.main -o ../target/site-serve)
    ./target/site-serve "$OUT" 20997
    ;;
  shots)
    bash test/smoke.sh >/dev/null 2>&1 || true   # builds target/bloodrouter + keeps the mock honest (ignored on purpose)
    (cd site && blood build shots.main -o ../target/site-shots)
    timeout 120 ./target/site-shots
    ;;
  verify)
    "$0" build >/dev/null
    (cd site && blood build serve_preview.main -o ../target/site-serve && blood build verify.main -o ../target/site-verify)
    ./target/site-verify "$OUT"
    ;;
  audit)
    "$0" build >/dev/null
    (cd site && blood build serve_preview.main -o ../target/site-serve && blood build audit.main -o ../target/site-audit)
    ./target/site-audit "$OUT"
    ;;
  test)
    (cd site && blood test)
    ;;
  deploy)
    [ -f "$OUT/index.html" ] || "$0" build
    export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-ad71e3427e1a16d6d041a09014897b28}"
    wrangler pages project create bloodrouter --production-branch main >/dev/null 2>&1 || true
    wrangler pages deploy "$OUT" --project-name bloodrouter --branch main --commit-dirty=true
    ;;
  *)
    echo "usage: $0 build|preview|shots|verify|audit|test|deploy" >&2; exit 2 ;;
esac
