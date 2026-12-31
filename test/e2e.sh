#!/usr/bin/env bash
# e2e chain for release: smoke (isolated db/port), then dashboard ui.ts + ui-plugins.ts on the seeded db, then ui6.ts
# on a FRESH db (its assertions assume only the providers it creates itself, and it exercises the setup path).
set -u
cd "$(dirname "$0")/.."
export OUT=/tmp/bloodrouter-test PORT=20995; mkdir -p "$OUT"; export BLOODROUTER_DB=$OUT/bloodrouter.db
# BR: binary under test. Default ./target/bloodrouter (never the repo root: that is the systemd ExecStart path in prod).
export BR_BIN=${BR_BIN:-./target/bloodrouter}
pkill -f "test/mock-upstream.js" 2>/dev/null; sleep 0.3
bash test/smoke.sh > "$OUT/smoke.txt" 2>&1; echo "smoke: $(tail -1 "$OUT/smoke.txt")"
bun test/mock-upstream.js > "$OUT/mock.log" 2>&1 & MOCK=$!
start_br() { "$BR_BIN" > "$OUT/br.log" 2>&1 & BR=$!; sleep 1.5; }
start_br
# dashboard JS must parse: a broken ui.blood string would otherwise serve a dead page and every UI suite fails at login with no cause
bun -e 'const h=await (await fetch("http://127.0.0.1:20995/")).text();const js=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join("\n");try{new Function(js);console.log("ui js: parses")}catch(e){console.log("FAIL ui js syntax: "+e.message);process.exit(1)}' || { echo "FAIL dashboard JS does not parse"; kill $BR $MOCK; exit 1; }
trap 'kill $BR $MOCK 2>/dev/null' EXIT
for t in "ui.ts http://127.0.0.1:20995" "ui-plugins.ts http://127.0.0.1:20995"; do
  echo "=== $t"; PW=smoke-pass-1 bun test/$t 2>&1 | grep -v "^ok "
done
# ui6: fresh instance. Wipe the db (NOT data/: $BLOODROUTER_DB lives in $OUT), restart, setup happens inside ui6.
kill $BR 2>/dev/null; wait $BR 2>/dev/null; rm -f "$BLOODROUTER_DB"*; start_br
echo "=== ui6.ts http://127.0.0.1:20995 e2e-pass-6"; bun test/ui6.ts http://127.0.0.1:20995 e2e-pass-6 2>&1 | grep -v "^ok "
