#!/usr/bin/env bash
# Footprint bench for README: isolated instance (mock upstream :9091, gateway :20995, fresh db in /tmp/bloodrouter-bench).
# 600 streamed requests at 50 concurrency; samples anonymous heap (Pss_Anon from smaps_rollup) idle / peak / after.
# Never touches data/ or :20130. Needs bun, curl, sudo -n (for /proc/<pid>/smaps_rollup of the root-owned proc).
set -u
OUT=/tmp/bloodrouter-bench
BR_BIN=${BR_BIN:-./target/bloodrouter}
rm -rf "$OUT"; mkdir -p "$OUT"
pkill -f "test/mock-upstream.js" 2>/dev/null; sleep 0.3
bun test/mock-upstream.js > "$OUT/mock.log" 2>&1 &
BLOODROUTER_DB="$OUT/bloodrouter.db" PORT=20995 "$BR_BIN" > "$OUT/br.log" 2>&1 &
BR=$!; sleep 1.5
bun test/seed.ts "$OUT/bloodrouter.db" > "$OUT/seed.log" 2>&1 || { echo "seed failed"; kill $BR; exit 1; }
heap() { sudo -n grep -E "^Rss:|^Pss_Anon:" /proc/$BR/smaps_rollup | awk '{printf "%s %.1f MB   ", $1, $2/1024}'; echo; }
echo -n "idle:    "; heap
BODY='{"model":"mock-1","stream":true,"stream_options":{"include_usage":true},"messages":[{"role":"user","content":"hi"}]}'
curl -s -o /dev/null -w "warmup: %{http_code}\n" -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' http://127.0.0.1:20995/v1/chat/completions -d "$BODY"
echo 0 > "$OUT/peak.txt"
( peak=0; while [ -d /proc/$BR ]; do v=$(sudo -n awk '/^Pss_Anon/ {print int($2/1024)}' /proc/$BR/smaps_rollup 2>/dev/null || echo 0); [ "${v:-0}" -gt "$peak" ] && { peak=$v; echo $peak > "$OUT/peak.txt"; }; sleep 0.05; done ) &
PK=$!
start=$(date +%s.%N)
seq 600 | xargs -P 50 -I{} curl -s -o /dev/null -w "%{http_code}\n" -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' http://127.0.0.1:20995/v1/chat/completions -d "$BODY" > "$OUT/codes.txt"
end=$(date +%s.%N)
kill $PK 2>/dev/null; sleep 0.2
echo "codes: $(sort "$OUT/codes.txt" | uniq -c | tr '\n' ' ')"
awk -v s="$start" -v e="$end" 'BEGIN { printf "wall: %.2f s   rps: %.0f\n", e - s, 600 / (e - s) }' 
echo -n "after:   "; heap
echo "peak heap during load: $(cat "$OUT/peak.txt") MB"
python3 -c "import sqlite3;c=sqlite3.connect('file:$OUT/bloodrouter.db?mode=ro',uri=True);print('usage rows:',c.execute('select count(*) from usage_history').fetchone()[0])" 2>/dev/null
kill $BR; pkill -f "test/mock-upstream.js"
echo "binary: $(stat -c %s "$BR_BIN" | awk '{printf "%.1f MB", $1/1048576}')  $(file -b "$BR_BIN" | cut -d, -f1-2)"
