#!/usr/bin/env bash
# Marketing site (site/) built with blood-web. Usage: scripts/site.sh build|preview|shots|verify|audit|test|deploy
# build  -> target/site-dist (static, 0 B WASM). preview -> http://127.0.0.1:20997. deploy -> Cloudflare Pages
# project `bloodrouter` (production branch main). Never touches ./bloodrouter or the systemd service.
# verify -> links, theme, tabs, copy, SEO. audit -> UI checklists: contrast, targets, overflow, focus, mobile.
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
    bun site/serve.ts "$OUT" 20997
    ;;
  shots)
    bash test/smoke.sh >/dev/null 2>&1 || true   # warms nothing; keeps mock + binary honest (ignored on purpose)
    timeout 120 bun site/shots.ts
    ;;
  verify)
    "$0" build >/dev/null
    bun site/verify.ts "$OUT"
    ;;
  audit)
    "$0" build >/dev/null
    bun site/audit.ts "$OUT"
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
