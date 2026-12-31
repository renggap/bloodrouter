#!/usr/bin/env bash
# e2e chain for release: smoke (isolated db/port), then dashboard ui.ts + ui6.ts + ui-plugins.ts with mock upstream alive.
set -u
cd "$(dirname "$0")/.."
export OUT=/tmp/bloodrouter-test PORT=20995; mkdir -p "$OUT"; export BLOODROUTER_DB=$OUT/bloodrouter.db
pkill -f "test/mock-upstream.js" 2>/dev/null; sleep 0.3
bash test/smoke.sh > "$OUT/smoke.txt" 2>&1; echo "smoke: $(tail -1 "$OUT/smoke.txt")"
bun test/mock-upstream.js > "$OUT/mock.log" 2>&1 & MOCK=$!
./bloodrouter > "$OUT/br.log" 2>&1 & BR=$!
trap 'kill $BR $MOCK 2>/dev/null' EXIT
sleep 1.5
for t in "ui.ts http://127.0.0.1:20995" "ui6.ts http://127.0.0.1:20995 smoke-pass-1" "ui-plugins.ts http://127.0.0.1:20995"; do
  echo "=== $t"; PW=smoke-pass-1 bun test/$t 2>&1 | grep -v "^ok "
done
