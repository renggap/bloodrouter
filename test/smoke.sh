#!/usr/bin/env bash
# e2e smoke: mock upstream + bloodrouter + curl. Usage: test/smoke.sh
set -u
shopt -s lastpipe  # last pipe stage runs in this shell, so chk's pass/fail counters and the exit code see piped checks
cd "$(dirname "$0")/.."
ROOT=$PWD
OUT=${OUT:-${TMPDIR:-/tmp}/bloodrouter-test}; mkdir -p "$OUT"; LOG=$OUT/br.log
# Isolated instance: own port + db (BLOODROUTER_DB/PORT are read by server.blood). Never touches data/ or a
# systemd-run bloodrouter on :20130; the old `rm -f data/*.db` + `pkill ./bloodrouter` wiped the live db once.
export PORT=${PORT:-20995} BLOODROUTER_DB=$OUT/bloodrouter.db
pkill -f "test/mock-upstream.js" 2>/dev/null; sleep 0.3
rm -f "$BLOODROUTER_DB"*
bun test/mock-upstream.js > $OUT/mock.log 2>&1 &
MOCK=$!
# BR_BIN: binary under test (default ./target/bloodrouter). Never the repo root or a running prod path.
"${BR_BIN:-./target/bloodrouter}" > "$LOG" 2>&1 &
BR=$!
trap 'kill $BR $MOCK 2>/dev/null' EXIT
sleep 1.2
bun test/seed.ts "$BLOODROUTER_DB" || { echo "seed failed"; exit 1; }
B=localhost:$PORT
pass=0; fail=0
chk() { # chk <name> <want-substr> ; reads body from stdin
  local name=$1 want=$2; local body; body=$(cat)
  if [[ "$body" == *"$want"* ]]; then echo "ok   $name"; pass=$((pass+1)); else echo "FAIL $name: want [$want] got: $(echo "$body" | head -c 300)"; fail=$((fail+1)); fi
}
echo "--- models (no key)"; curl -s $B/v1/models | chk "models no key -> 401" '"error":"missing or invalid API key"'
echo "--- models (bad key)"; curl -s -H 'Authorization: Bearer br-nope' $B/v1/models | chk "models bad key -> 401" '"error":"invalid API key"'
echo "--- models (good key)"; curl -s -H 'Authorization: Bearer br-test123' $B/v1/models | chk "models ok" '"id":"mock-1"'
echo "--- stream"; curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","stream":true,"stream_options":{"include_usage":true},"messages":[{"role":"user","content":"hi"}]}' > $OUT/stream.txt
grep -q '"auth":"Bearer sk-upstream-secret"' $OUT/stream.txt && { echo "ok   stream key injected"; pass=$((pass+1)); } || { echo "FAIL stream key injection"; cat $OUT/stream.txt | head -c 400; fail=$((fail+1)); }
grep -q '"content":"hello "' $OUT/stream.txt && { echo "ok   stream chunk 1"; pass=$((pass+1)); } || { echo "FAIL chunk 1"; fail=$((fail+1)); }
grep -q '"content":"mock-1"' $OUT/stream.txt && { echo "ok   stream chunk 3"; pass=$((pass+1)); } || { echo "FAIL chunk 3"; fail=$((fail+1)); }
grep -q 'data: \[DONE\]' $OUT/stream.txt && { echo "ok   stream DONE"; pass=$((pass+1)); } || { echo "FAIL DONE"; fail=$((fail+1)); }
echo "--- non-stream"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "non-stream passthrough" '"content":"hello from mock-1"'
# Body over http's 1 MiB server default must pass on /v1 (multi-image + long-context requests).
echo "--- big body (2 MiB)"; printf '{"model":"mock-1","messages":[{"role":"user","content":"%s"}]}' "$(head -c 2097152 /dev/zero | tr '\\0' 'a')" > $OUT/big.json; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' --data-binary @$OUT/big.json $B/v1/chat/completions | chk "2 MiB body accepted" '"content":"hello from mock-1"'
echo "--- unknown model"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"nope"}' | chk "unknown model -> 404" 'no provider for model nope'
echo "--- anthropic client -> openai provider (non-stream)"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-1","max_tokens":10,"system":"sys","messages":[{"role":"user","content":"hi"}]}' | chk "o2c non-stream" '"type":"message","role":"assistant","model":"mock-1"'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-1","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}' | chk "o2c non-stream content" '"content":[{"type":"text","text":"hello from mock-1"}]'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-1","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}' | chk "o2c non-stream usage" '"input_tokens":3,"output_tokens":4'
echo "--- anthropic client -> openai provider (stream)"; curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-1","max_tokens":10,"stream":true,"messages":[{"role":"user","content":"hi"}]}' > $OUT/o2c.txt
grep -q '^event: message_start' $OUT/o2c.txt && { echo "ok   o2c stream message_start"; pass=$((pass+1)); } || { echo "FAIL o2c message_start"; fail=$((fail+1)); }
grep -q '"type":"text_delta","text":"hello "' $OUT/o2c.txt && { echo "ok   o2c stream text_delta"; pass=$((pass+1)); } || { echo "FAIL o2c text_delta"; cat $OUT/o2c.txt | head -c 500; fail=$((fail+1)); }
grep -q '"type":"text_delta","text":"mock-1"' $OUT/o2c.txt && { echo "ok   o2c stream chunk 3"; pass=$((pass+1)); } || { echo "FAIL o2c chunk 3"; fail=$((fail+1)); }
grep -q '"stop_reason":"end_turn"},"usage":{"input_tokens":3,"output_tokens":4}' $OUT/o2c.txt && { echo "ok   o2c stream usage"; pass=$((pass+1)); } || { echo "FAIL o2c usage"; grep message_delta $OUT/o2c.txt | head -c 300; fail=$((fail+1)); }
tail -c 60 $OUT/o2c.txt | grep -q 'event: message_stop' && { echo "ok   o2c stream message_stop"; pass=$((pass+1)); } || { echo "FAIL o2c message_stop"; fail=$((fail+1)); }
grep -q 'chat.completion.chunk' $OUT/o2c.txt && { echo "FAIL o2c leaked openai chunk"; fail=$((fail+1)); }
echo "--- openai client -> anthropic provider (non-stream)"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude","messages":[{"role":"system","content":"s"},{"role":"user","content":"hi"}]}' | chk "c2o non-stream" '"object":"chat.completion","created":'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude","messages":[{"role":"user","content":"hi"}]}' | chk "c2o non-stream content+key" '"content":"claude says sk-ant-upstream"'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude","messages":[{"role":"user","content":"hi"}]}' | chk "c2o non-stream finish" '"finish_reason":"stop"'
echo "--- openai client -> anthropic provider (stream)"; curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude","stream":true,"messages":[{"role":"user","content":"hi"}]}' > $OUT/c2o.txt
grep -q '"id":"chatcmpl-msg_mock"' $OUT/c2o.txt && { echo "ok   c2o stream id"; pass=$((pass+1)); } || { echo "FAIL c2o id"; head -c 300 $OUT/c2o.txt; fail=$((fail+1)); }
grep -q '"content":"claude says sk-ant-upstream "' $OUT/c2o.txt && { echo "ok   c2o stream text 1 (key injected)"; pass=$((pass+1)); } || { echo "FAIL c2o text 1"; fail=$((fail+1)); }
grep -q '"content":"mock-claude"' $OUT/c2o.txt && { echo "ok   c2o stream text 2"; pass=$((pass+1)); } || { echo "FAIL c2o text 2"; fail=$((fail+1)); }
grep -q '"finish_reason":"stop"' $OUT/c2o.txt && { echo "ok   c2o stream finish"; pass=$((pass+1)); } || { echo "FAIL c2o finish"; fail=$((fail+1)); }
grep -q '"prompt_tokens":5,"completion_tokens":2' $OUT/c2o.txt && { echo "ok   c2o stream usage"; pass=$((pass+1)); } || { echo "FAIL c2o usage"; grep finish_reason $OUT/c2o.txt | head -c 300; fail=$((fail+1)); }
grep -q 'data: \[DONE\]' $OUT/c2o.txt && { echo "ok   c2o stream DONE"; pass=$((pass+1)); } || { echo "FAIL c2o DONE"; fail=$((fail+1)); }
grep -q 'event: message_start' $OUT/c2o.txt && { echo "FAIL c2o leaked anthropic event"; fail=$((fail+1)); }
echo "--- upstream error passthrough"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude",' | head -c 200 | chk "bad body -> 400" 'invalid JSON body'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-fail","messages":[{"role":"user","content":"hi"}]}' | chk "upstream 500 passes through verbatim" 'mock exploded'
echo "--- combos + breaker"; for i in 1 2 3; do curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-combo","messages":[{"role":"user","content":"hi"}]}' > $OUT/combo.txt; done
grep -q 'mock exploded' $OUT/combo.txt && { echo "FAIL combo leaked head 500 instead of retrying next step"; fail=$((fail+1)); } || { echo "ok   combo: head 500 -> retry next step in-flight"; pass=$((pass+1)); }
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-combo","messages":[{"role":"user","content":"hi"}]}' | chk "combo breaker open -> fallback to prov-claude" '"model":"mock-claude","choices":[{"index":0,"message":{"role":"assistant","content":"claude says sk-ant-upstream"}'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-fail","messages":[{"role":"user","content":"hi"}]}' | chk "direct model: breaker open -> 404" 'no provider for model mock-fail'
echo "--- usage logged"; bun -e 'const {Database}=require("bun:sqlite");const d=new Database(process.env.BLOODROUTER_DB,{readonly:true});console.log(JSON.stringify(d.query("SELECT provider,model,api_key_name,status,prompt_tokens,completion_tokens FROM usage_history ORDER BY id").all()))' > $OUT/usage.json
chk "usage rows" '"provider":"Mock"' < $OUT/usage.json
chk "usage tokens: passthrough non-stream" '"model":"mock-1","api_key_name":"test","status":"ok","prompt_tokens":3,"completion_tokens":4' < $OUT/usage.json
chk "usage tokens: passthrough stream (2nd row)" '"status":"ok","prompt_tokens":3,"completion_tokens":4},{"provider":"Mock","model":"mock-1","api_key_name":"test","status":"ok","prompt_tokens":3,"completion_tokens":4}' < $OUT/usage.json
chk "usage tokens: cross-dialect" '"model":"mock-claude","api_key_name":"test","status":"ok","prompt_tokens":5,"completion_tokens":2' < $OUT/usage.json
chk "usage status: upstream 500" '"status":"upstream 500"' < $OUT/usage.json
echo "--- dashboard UI + API"; curl -s $B/ | chk "index html" '<main id=main></main><footer>Built with <a href=https://github.com/anomalyco/blood'
curl -s $B/ | chk "footer credits + changelog modal" 'JokoUI</a> (MIT).</footer><div class=modal id=cl-modal aria-hidden=true>'
curl -s $B/logo.svg | chk "logo.svg cropped to the card (no transparent margin)" 'viewBox="8 8 240 240"'
{ curl -s $B/favicon.ico | cmp -s - assets/favicon.ico && echo same || echo differs; } | chk "favicon.ico served == assets/favicon.ico" same
J=$OUT/cj; rm -f $J
curl -s $B/api/providers | chk "unauth -> 401" '"error":"unauthenticated"'
curl -s -c $J -H 'content-type: application/json' $B/api/setup -d '{"password":"smoke-pass-1"}' | chk "setup" '"ok":true'
curl -s -b $J -H 'content-type: application/json' $B/api/login -d '{"password":"wrong-pass"}' | chk "wrong password -> 401" 'wrong password'
curl -s -c $J -H 'content-type: application/json' $B/api/login -d '{"password":"smoke-pass-1"}' | chk "login" '"ok":true'
curl -s -b $J $B/api/update/check | chk "running version == package.blood (update.blood VERSION bumped)" '"current":"'$(sed -n 's/.*version:[[:space:]]*"\([^"]*\)".*/\1/p' package.blood | head -1)'"'
# a new build must not reuse the previous build's cached GitHub lookup (cache key carries VERSION)
VER=$(sed -n 's/.*version:[[:space:]]*"\([^"]*\)".*/\1/p' package.blood | head -1)
bun -e 'const {Database}=require("bun:sqlite");const d=new Database(process.argv[1]);d.exec("PRAGMA busy_timeout=5000");const now=Math.floor(Date.now()/1000);for(const [k,v] of [["release_feed","https://api.github.com/repos/renggap/bloodrouter/releases/latest"],["checked_at",String(now)],["release",JSON.stringify({tag_name:"v0.0.1",body:"stale",html_url:"",published_at:"",assets:[]})]])d.query("INSERT INTO kv (scope,key,value) VALUES (?,?,?) ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value").run("update",k,v)' "$BLOODROUTER_DB"
curl -s -b $J $B/api/update/check > $OUT/upd.json
grep -q '"latest":"v0.0.1"' $OUT/upd.json && { echo "FAIL stale cache reused across versions"; fail=$((fail+1)); } || { echo "ok   update cache invalidated when VERSION changes"; pass=$((pass+1)); }
grep -q "$VER" <(bun -e 'const {Database}=require("bun:sqlite");console.log(new Database(process.argv[1],{readonly:true}).query("SELECT value FROM kv WHERE scope=\"update\" AND key=\"release_feed\"").get()?.value??"")' "$BLOODROUTER_DB") && { echo "ok   release_feed cache key carries VERSION"; pass=$((pass+1)); } || { echo "FAIL release_feed key has no VERSION"; fail=$((fail+1)); }
echo "--- plugins"; curl -s -b $J $B/api/plugins | chk "plugins list (all off)" '"id":"ponytail","name":"Ponytail"'
curl -s -b $J -H 'content-type: application/json' $B/api/plugins/toggle -d '{"id":"ponytail","enabled":true,"variant":"lite"}' | chk "plugin enable" '"enabled":true,"variant":"lite"'
curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","stream":true,"messages":[{"role":"user","content":"hi"}]}' | grep -oF '<plugin name=\"Ponytail\">' | chk "plugin injected into system prompt (openai client)" '<plugin name=\"Ponytail\">'
curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-claude","max_tokens":10,"stream":true,"messages":[{"role":"user","content":"hi"}]}' | grep -oF '<plugin name=\"Ponytail\">' | chk "plugin injected (anthropic client -> anthropic provider)" '<plugin name=\"Ponytail\">'
curl -s -b $J -H 'content-type: application/json' $B/api/plugins/toggle -d '{"id":"nope","enabled":true}' | chk "unknown plugin -> 404" 'no such plugin'
curl -s -b $J -H 'content-type: application/json' $B/api/plugins/toggle -d '{"id":"ponytail","enabled":false,"variant":"lite"}' | chk "plugin disable" '"enabled":false'
curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","stream":true,"messages":[{"role":"user","content":"hi"}]}' > $OUT/poff.txt; grep -q 'plugin name' $OUT/poff.txt && { echo "FAIL plugin still injected after disable"; fail=$((fail+1)); } || { echo "ok   plugin off -> no injection"; pass=$((pass+1)); }
curl -s -b $J $B/api/plugins | grep -o '"id":"breaker","name":"Circuit Breaker"[^}]*"enabled":true' | chk "circuit breaker on by default" '"enabled":true'
curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","stream":true,"messages":[{"role":"user","content":"go"},{"role":"assistant","tool_calls":[{"id":"x","type":"function","function":{"name":"read","arguments":"{}"}}]},{"role":"tool","content":"same"},{"role":"assistant","tool_calls":[{"id":"x","type":"function","function":{"name":"read","arguments":"{}"}}]},{"role":"tool","content":"same"},{"role":"assistant","tool_calls":[{"id":"x","type":"function","function":{"name":"read","arguments":"{}"}}]},{"role":"tool","content":"same"}]}' > $OUT/lg0.txt; grep -q 'ROUTER NOTE' $OUT/lg0.txt && { echo "FAIL loop guard fired while off"; fail=$((fail+1)); } || { echo "ok   loop guard off -> untouched"; pass=$((pass+1)); }
curl -s -b $J -H 'content-type: application/json' $B/api/plugins/toggle -d '{"id":"loopguard","enabled":true}' | chk "loop guard enable" '"id":"loopguard","name":"Loop Guard","repo":"https://github.com/Vanszs/VansRouter","blurb":"Detects repeating tool-call sequences and text-only planning loops in the message history and appends a correction to the last message.","variants":["on"],"enabled":true,"variant":"on"'
curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","stream":true,"messages":[{"role":"user","content":"go"},{"role":"assistant","tool_calls":[{"id":"x","type":"function","function":{"name":"read","arguments":"{}"}}]},{"role":"tool","content":"same"},{"role":"assistant","tool_calls":[{"id":"x","type":"function","function":{"name":"read","arguments":"{}"}}]},{"role":"tool","content":"same"},{"role":"assistant","tool_calls":[{"id":"x","type":"function","function":{"name":"read","arguments":"{}"}}]},{"role":"tool","content":"same"}]}' | grep -oF '[ROUTER NOTE: You have called the same tool with identical arguments multiple times' | chk "loop guard: repeated tool call -> note on last tool message" '[ROUTER NOTE: You have called the same tool with identical arguments multiple times'
curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-claude","max_tokens":10,"stream":true,"messages":[{"role":"user","content":"go"},{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"grep","input":{"q":"foo"}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"nope"}]},{"role":"assistant","content":[{"type":"tool_use","id":"t2","name":"grep","input":{"q":"foo"}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"t2","content":"nope"}]},{"role":"assistant","content":[{"type":"tool_use","id":"t3","name":"grep","input":{"q":"foo"}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"t3","content":"nope"}]}]}' > $OUT/lg2.txt; grep -q 'LOOPGUARD.*ROUTER NOTE' $OUT/mock.log && { echo "ok   loop guard fires for anthropic client too (upstream saw the note)"; pass=$((pass+1)); } || { echo "FAIL loop guard anthropic"; fail=$((fail+1)); }
curl -s -b $J -H 'content-type: application/json' $B/api/plugins/toggle -d '{"id":"loopguard","enabled":false}' | chk "loop guard disable" '"id":"loopguard","name":"Loop Guard","repo":"https://github.com/Vanszs/VansRouter","blurb":"Detects repeating tool-call sequences and text-only planning loops in the message history and appends a correction to the last message.","variants":["on"],"enabled":false,"variant":"on"'
curl -s -b $J -H 'content-type: application/json' $B/api/plugins/toggle -d '{"id":"breaker","enabled":false}' | grep -o '"id":"breaker"[^}]*"enabled":false' | chk "circuit breaker off" '"enabled":false'
curl -s -b $J -H 'content-type: application/json' $B/api/plugins/toggle -d '{"id":"breaker","enabled":true}' | grep -o '"id":"breaker"[^}]*"enabled":true' | chk "circuit breaker back on" '"enabled":true'
curl -s -b $J -H 'content-type: application/json' $B/api/providers -d '{"name":"Mock2","base_url":"http://127.0.0.1:9091","api_key":"sk-x","dialect":"openai","models":["mock-2"]}' > $OUT/p2.json
chk "provider create" '"ok":true,"id":"prov-' < $OUT/p2.json
P2=$(sed 's/.*"id":"\([^"]*\)".*/\1/' $OUT/p2.json)
curl -s -b $J -H 'content-type: application/json' $B/api/providers -d '{"id":"'$P2'","name":"Mock2","base_url":"http://127.0.0.1:9091","api_key":"sk-x","dialect":"openai","models":["mock-2"],"priority":7}' | chk "provider update" '"ok":true,"id":"'$P2'"'
curl -s -b $J $B/api/providers | chk "provider list (priority kept, created_at set, api_key masked)" '"id":"'$P2'","name":"Mock2","base_url":"http://127.0.0.1:9091","api_key":"****","dialect":"openai","auth_header":"bearer","models":["mock-2"],"extra_headers":{},"proxy_url":"","priority":7,"is_active":1,"kind":"llm","created_at":"20'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-2","messages":[{"role":"user","content":"hi"}]}' | chk "new provider routes" '"content":"hello from mock-2"'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"Mock2/mock-2","messages":[{"role":"user","content":"hi"}]}' | chk "Name/model pin routes, prefix stripped upstream" '"content":"hello from mock-2"'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"Mock2/mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "pin to provider lacking model -> 404" 'no provider for model Mock2/mock-1'
curl -s -H 'Authorization: Bearer br-test123' $B/v1/models | chk "models list has pinned id" '"id":"Mock/mock-1"'
curl -s -b $J -H 'content-type: application/json' $B/api/providers -d '{"name":"Mock","base_url":"http://127.0.0.1:9091","api_key":"sk-x","dialect":"openai","models":["mock-9"]}' | chk "duplicate provider name -> 409" '"error":"provider name already exists"'
curl -s -b $J -H 'content-type: application/json' -X DELETE $B/api/providers -d '{"id":"'$P2'"}' | chk "provider delete" '"ok":true'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-2","messages":[{"role":"user","content":"hi"}]}' | chk "deleted provider -> 404" 'no provider for model mock-2'
curl -s -b $J -H 'content-type: application/json' $B/api/providers -d '{"name":"bad","base_url":"http://x","models":"nope"}' | chk "provider validation" 'models (JSON array) required'
curl -s -b $J -H 'content-type: application/json' $B/api/keys -d '{"name":"k2"}' > $OUT/k2.json
chk "key create (generated)" '"ok":true,"id":"key-' < $OUT/k2.json
K2=$(curl -s -b $J $B/api/keys | sed 's/.*"key":"\(br-[a-f0-9]*\)","name":"k2".*/\1/')
curl -s -H "Authorization: Bearer $K2" -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "new key works" '"content":"hello from mock-1"'
curl -s -b $J -H 'content-type: application/json' -X DELETE $B/api/keys -d '{"id":"'$(sed 's/.*"id":"\([^"]*\)".*/\1/' $OUT/k2.json)'"}' | chk "key delete" '"ok":true'
curl -s -H "Authorization: Bearer $K2" -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "deleted key -> 401" 'invalid API key'
echo "--- key limits + expiry"; curl -s -b $J -H 'content-type: application/json' $B/api/keys -d '{"name":"klim","max_tokens":7}' > $OUT/klim.json
chk "key create with max_tokens" '"ok":true,"id":"key-' < $OUT/klim.json
KL=$(sed 's/.*"id":"\([^"]*\)".*/\1/' $OUT/klim.json); KLKEY=$(curl -s -b $J $B/api/keys | sed 's/.*"key":"\(br-[a-f0-9]*\)","name":"klim".*/\1/')
curl -s -H "Authorization: Bearer $KLKEY" -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "limited key: 1st request ok (7 of 7 tokens)" '"content":"hello from mock-1"'
curl -s -D $OUT/klim.h -H "Authorization: Bearer $KLKEY" -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' > $OUT/klim429.txt
grep -qi '^HTTP/[^ ]* 429' $OUT/klim.h && { echo "ok   limited key: over budget -> 429"; pass=$((pass+1)); } || { echo "FAIL over budget status"; head -3 $OUT/klim.h; fail=$((fail+1)); }
grep -qi '^retry-after: [0-9]' $OUT/klim.h && { echo "ok   limited key: Retry-After until the 1st"; pass=$((pass+1)); } || { echo "FAIL no Retry-After"; fail=$((fail+1)); }
chk "limited key: 429 body names the limit" 'monthly limit of 7 tokens (7 used)' < $OUT/klim429.txt
curl -s -b $J $B/api/keys | chk "key list carries per-key monthly used" '"'$KL'":"7"'
curl -s -b $J -H 'content-type: application/json' $B/api/keys -d '{"id":"'$KL'","name":"klim","max_tokens":0}' | chk "key update: limit removed" '"ok":true,"id":"'$KL'"'
curl -s -H "Authorization: Bearer $KLKEY" -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "unlimited again -> ok" '"content":"hello from mock-1"'
curl -s -b $J $B/api/keys -d '{"id":"'$KL'","name":"klim","expires_at":"2000-01-01T00:00:00Z"}' | chk "key update: expiry set" '"ok":true'
curl -s -H "Authorization: Bearer $KLKEY" -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "expired key -> 401" '"error":"API key klim expired at 2000-01-01T00:00:00Z"'
curl -s -b $J $B/api/keys | sed 's/.*"key":"\(br-[a-f0-9]*\)","name":"klim".*/\1/' | chk "key update with blank key keeps the stored key" "$KLKEY"
curl -s -b $J -H 'content-type: application/json' $B/api/keys -d '{"id":"'$KL'","name":"klim","expires_at":""}' | chk "key update: expiry cleared" '"ok":true'
curl -s -H "Authorization: Bearer $KLKEY" $B/v1/models | chk "limited key still lists models (gate is chat/messages only)" '"id":"mock-1"'
curl -s -b $J -H 'content-type: application/json' $B/api/keys -d '{"name":"bad","max_tokens":-1}' | chk "negative max_tokens -> 400" 'max_tokens must be 0 (unlimited)'
curl -s -b $J -H 'content-type: application/json' $B/api/keys -d '{"name":"bad","expires_at":"tomorrow"}' | chk "bad expires_at -> 400" 'expires_at must be an ISO 8601 UTC timestamp'
curl -s -b $J -H 'content-type: application/json' $B/api/keys -d '{"name":"bad","expires_at":"2099-01-01T00:00"}' | chk "zoneless expires_at -> 400" 'expires_at must be an ISO 8601 UTC timestamp'
curl -s -b $J -H 'content-type: application/json' -X DELETE $B/api/keys -d '{"id":"'$KL'"}' | chk "key delete (limited)" '"ok":true'
curl -s -b $J -H 'content-type: application/json' $B/api/combos -d '{"name":"c2","models":[{"providerId":"prov-mock","model":"mock-1"}]}' | chk "combo create" '"ok":true,"id":"combo-'
curl -s -b $J $B/api/combos | chk "combo list" '"name":"c2","kind":"fallback","models":[{"providerId":"prov-mock","model":"mock-1"}]'
curl -s -b $J -H 'content-type: application/json' $B/api/combos -d '{"name":"bad","kind":"random","models":[]}' | chk "combo bad kind -> 400" '"error":"kind must be fallback, round-robin or weighted"'
curl -s -b $J -H 'content-type: application/json' $B/api/combos -d '{"name":"a/b","models":[]}' | chk "combo name with slash -> 400" 'combo name cannot contain'
curl -s -b $J -H 'content-type: application/json' $B/api/combos -d '{"name":"hw","kind":"weighted","models":[{"providerId":"prov-mock","model":"mock-1","weight":9999}]}' | chk "combo weight > 1000 -> 400" '"error":"step weight must be <= 1000"'
# round-robin / weighted: need a 2nd live provider, create a throwaway one
curl -s -b $J -H 'content-type: application/json' $B/api/providers -d '{"name":"MockRR","base_url":"http://127.0.0.1:9091","api_key":"sk-x","dialect":"openai","models":["mock-2"]}' > $OUT/prr.json
PRR=$(sed 's/.*"id":"\([^"]*\)".*/\1/' $OUT/prr.json)
curl -s -b $J -H 'content-type: application/json' $B/api/combos -d '{"name":"crr","kind":"round-robin","models":[{"providerId":"prov-mock","model":"mock-1"},{"providerId":"'$PRR'","model":"mock-2"}]}' | chk "combo round-robin create" '"ok":true'
for i in 1 2 3 4; do curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"crr","messages":[{"role":"user","content":"hi"}]}' | grep -o 'hello from mock-[0-9]' >> $OUT/rr.txt; done
RR=$(tr '\n' ' ' < $OUT/rr.txt); if [[ $RR == "hello from mock-1 hello from mock-2 hello from mock-1 hello from mock-2 " ]]; then echo "ok   combo round-robin starts at step 1, alternates: $RR"; pass=$((pass+1)); else echo "FAIL combo round-robin order: got $RR"; fail=$((fail+1)); fi
curl -s -b $J -H 'content-type: application/json' $B/api/combos -d '{"name":"cw","kind":"weighted","models":[{"providerId":"prov-mock","model":"mock-1","weight":2},{"providerId":"'$PRR'","model":"mock-2","weight":1}]}' | chk "combo weighted create (w 2 vs 1)" '"ok":true'
# smooth weighted rr, w 2:1 -> exact sequence A B A A B A (2/3 vs 1/3), deterministic
for i in 1 2 3 4 5 6; do curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"cw","messages":[{"role":"user","content":"hi"}]}' | grep -o 'hello from mock-[0-9]' >> $OUT/w.txt; done
W=$(tr '\n' ' ' < $OUT/w.txt); if [[ $W == "hello from mock-1 hello from mock-2 hello from mock-1 hello from mock-1 hello from mock-2 hello from mock-1 " ]]; then echo "ok   combo weighted w2:1 exact 2/3 split: $W"; pass=$((pass+1)); else echo "FAIL combo weighted order (want A B A A B A): got $W"; fail=$((fail+1)); fi
curl -s -b $J -H 'content-type: application/json' -X DELETE $B/api/providers -d '{"id":"'$PRR'"}' > /dev/null; rm -f $OUT/rr.txt $OUT/w.txt
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"c2","messages":[{"role":"user","content":"hi"}]}' | chk "combo routes" '"content":"hello from mock-1"'
curl -s -b $J $B/api/usage | chk "usage endpoint" '"days":['
curl -s -b $J $B/api/usage | chk "usage daily+monthly aggregates" '"months":[{"scope":"20'
curl -s -b $J $B/api/usage?page=2 | chk "usage ?page=2 parsed" '"page":2'
curl -s -b $J $B/api/usage?page=abc | chk "usage bad page -> 1" '"page":1'
curl -s -b $J -c $J -X POST $B/api/logout | chk "logout" '"ok":true'
curl -s -b $J $B/api/providers | chk "after logout -> 401" '"error":"unauthenticated"'
# 35 s silent gap mid-stream: the old default 30 s idle timeout aborted the upstream here (client saw a truncated body).
# Last: it adds a usage row, and the usage checks above depend on row order.
echo "--- stream slow gap (35 s)"; curl -sN --max-time 60 -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-slow","stream":true,"stream_options":{"include_usage":true},"messages":[{"role":"user","content":"hi"}]}' > $OUT/slow.txt
[ "$(wc -c < $OUT/slow.txt)" -gt 0 ] && grep -q 'data: \[DONE\]' $OUT/slow.txt && { echo "ok   slow gap stream DONE"; pass=$((pass+1)); } || { echo "FAIL slow gap stream"; head -c 300 $OUT/slow.txt; fail=$((fail+1)); }
echo "passed=$pass failed=$fail"; [[ $fail -eq 0 ]]
