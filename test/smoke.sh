#!/usr/bin/env bash
# e2e smoke: mock upstream + bloodrouter + curl. Usage: test/smoke.sh
set -u
shopt -s lastpipe  # last pipe stage runs in this shell, so chk's pass/fail counters and the exit code see piped checks
cd "$(dirname "$0")/.."
ROOT=$PWD
LOG=/root/.jcode/scratch/br.log
pkill -f "^\./bloodrouter$" 2>/dev/null; pkill -f "test/mock-upstream.js" 2>/dev/null; sleep 0.3
rm -f data/bloodrouter.db*
bun test/mock-upstream.js > /root/.jcode/scratch/mock.log 2>&1 &
MOCK=$!
(nohup ./bloodrouter > "$LOG" 2>&1 &)
sleep 1.2
bun test/seed.ts data/bloodrouter.db || { echo "seed failed"; exit 1; }
B=localhost:20130
pass=0; fail=0
chk() { # chk <name> <want-substr> ; reads body from stdin
  local name=$1 want=$2; local body; body=$(cat)
  if [[ "$body" == *"$want"* ]]; then echo "ok   $name"; pass=$((pass+1)); else echo "FAIL $name: want [$want] got: $(echo "$body" | head -c 300)"; fail=$((fail+1)); fi
}
echo "--- models (no key)"; curl -s $B/v1/models | chk "models no key -> 401" '"error":"missing or invalid API key"'
echo "--- models (bad key)"; curl -s -H 'Authorization: Bearer br-nope' $B/v1/models | chk "models bad key -> 401" '"error":"invalid API key"'
echo "--- models (good key)"; curl -s -H 'Authorization: Bearer br-test123' $B/v1/models | chk "models ok" '"id":"mock-1"'
echo "--- stream"; curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","stream":true,"stream_options":{"include_usage":true},"messages":[{"role":"user","content":"hi"}]}' > /root/.jcode/scratch/stream.txt
grep -q '"auth":"Bearer sk-upstream-secret"' /root/.jcode/scratch/stream.txt && { echo "ok   stream key injected"; pass=$((pass+1)); } || { echo "FAIL stream key injection"; cat /root/.jcode/scratch/stream.txt | head -c 400; fail=$((fail+1)); }
grep -q '"content":"hello "' /root/.jcode/scratch/stream.txt && { echo "ok   stream chunk 1"; pass=$((pass+1)); } || { echo "FAIL chunk 1"; fail=$((fail+1)); }
grep -q '"content":"mock-1"' /root/.jcode/scratch/stream.txt && { echo "ok   stream chunk 3"; pass=$((pass+1)); } || { echo "FAIL chunk 3"; fail=$((fail+1)); }
grep -q 'data: \[DONE\]' /root/.jcode/scratch/stream.txt && { echo "ok   stream DONE"; pass=$((pass+1)); } || { echo "FAIL DONE"; fail=$((fail+1)); }
echo "--- non-stream"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "non-stream passthrough" '"content":"hello from mock-1"'
echo "--- unknown model"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"nope"}' | chk "unknown model -> 404" 'no provider for model nope'
echo "--- anthropic client -> openai provider (non-stream)"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-1","max_tokens":10,"system":"sys","messages":[{"role":"user","content":"hi"}]}' | chk "o2c non-stream" '"type":"message","role":"assistant","model":"mock-1"'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-1","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}' | chk "o2c non-stream content" '"content":[{"type":"text","text":"hello from mock-1"}]'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-1","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}' | chk "o2c non-stream usage" '"input_tokens":3,"output_tokens":4'
echo "--- anthropic client -> openai provider (stream)"; curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/messages -d '{"model":"mock-1","max_tokens":10,"stream":true,"messages":[{"role":"user","content":"hi"}]}' > /root/.jcode/scratch/o2c.txt
grep -q '^event: message_start' /root/.jcode/scratch/o2c.txt && { echo "ok   o2c stream message_start"; pass=$((pass+1)); } || { echo "FAIL o2c message_start"; fail=$((fail+1)); }
grep -q '"type":"text_delta","text":"hello "' /root/.jcode/scratch/o2c.txt && { echo "ok   o2c stream text_delta"; pass=$((pass+1)); } || { echo "FAIL o2c text_delta"; cat /root/.jcode/scratch/o2c.txt | head -c 500; fail=$((fail+1)); }
grep -q '"type":"text_delta","text":"mock-1"' /root/.jcode/scratch/o2c.txt && { echo "ok   o2c stream chunk 3"; pass=$((pass+1)); } || { echo "FAIL o2c chunk 3"; fail=$((fail+1)); }
grep -q '"stop_reason":"end_turn"},"usage":{"input_tokens":3,"output_tokens":4}' /root/.jcode/scratch/o2c.txt && { echo "ok   o2c stream usage"; pass=$((pass+1)); } || { echo "FAIL o2c usage"; grep message_delta /root/.jcode/scratch/o2c.txt | head -c 300; fail=$((fail+1)); }
tail -c 60 /root/.jcode/scratch/o2c.txt | grep -q 'event: message_stop' && { echo "ok   o2c stream message_stop"; pass=$((pass+1)); } || { echo "FAIL o2c message_stop"; fail=$((fail+1)); }
grep -q 'chat.completion.chunk' /root/.jcode/scratch/o2c.txt && { echo "FAIL o2c leaked openai chunk"; fail=$((fail+1)); }
echo "--- openai client -> anthropic provider (non-stream)"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude","messages":[{"role":"system","content":"s"},{"role":"user","content":"hi"}]}' | chk "c2o non-stream" '"object":"chat.completion","created":'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude","messages":[{"role":"user","content":"hi"}]}' | chk "c2o non-stream content+key" '"content":"claude says sk-ant-upstream"'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude","messages":[{"role":"user","content":"hi"}]}' | chk "c2o non-stream finish" '"finish_reason":"stop"'
echo "--- openai client -> anthropic provider (stream)"; curl -sN -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude","stream":true,"messages":[{"role":"user","content":"hi"}]}' > /root/.jcode/scratch/c2o.txt
grep -q '"id":"chatcmpl-msg_mock"' /root/.jcode/scratch/c2o.txt && { echo "ok   c2o stream id"; pass=$((pass+1)); } || { echo "FAIL c2o id"; head -c 300 /root/.jcode/scratch/c2o.txt; fail=$((fail+1)); }
grep -q '"content":"claude says sk-ant-upstream "' /root/.jcode/scratch/c2o.txt && { echo "ok   c2o stream text 1 (key injected)"; pass=$((pass+1)); } || { echo "FAIL c2o text 1"; fail=$((fail+1)); }
grep -q '"content":"mock-claude"' /root/.jcode/scratch/c2o.txt && { echo "ok   c2o stream text 2"; pass=$((pass+1)); } || { echo "FAIL c2o text 2"; fail=$((fail+1)); }
grep -q '"finish_reason":"stop"' /root/.jcode/scratch/c2o.txt && { echo "ok   c2o stream finish"; pass=$((pass+1)); } || { echo "FAIL c2o finish"; fail=$((fail+1)); }
grep -q '"prompt_tokens":5,"completion_tokens":2' /root/.jcode/scratch/c2o.txt && { echo "ok   c2o stream usage"; pass=$((pass+1)); } || { echo "FAIL c2o usage"; grep finish_reason /root/.jcode/scratch/c2o.txt | head -c 300; fail=$((fail+1)); }
grep -q 'data: \[DONE\]' /root/.jcode/scratch/c2o.txt && { echo "ok   c2o stream DONE"; pass=$((pass+1)); } || { echo "FAIL c2o DONE"; fail=$((fail+1)); }
grep -q 'event: message_start' /root/.jcode/scratch/c2o.txt && { echo "FAIL c2o leaked anthropic event"; fail=$((fail+1)); }
echo "--- upstream error passthrough"; curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-claude",' | head -c 200 | chk "bad body -> 400" 'invalid JSON body'
echo "--- combos + breaker"; for i in 1 2 3; do curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-combo","messages":[{"role":"user","content":"hi"}]}' > /root/.jcode/scratch/combo.txt; done
grep -q 'mock exploded' /root/.jcode/scratch/combo.txt && { echo "ok   combo tries prov-fail first, 500 passthrough"; pass=$((pass+1)); } || { echo "FAIL combo first"; head -c 300 /root/.jcode/scratch/combo.txt; fail=$((fail+1)); }
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-combo","messages":[{"role":"user","content":"hi"}]}' | chk "combo breaker open -> fallback to prov-claude" '"model":"mock-claude","choices":[{"index":0,"message":{"role":"assistant","content":"claude says sk-ant-upstream"}'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-fail","messages":[{"role":"user","content":"hi"}]}' | chk "direct model: breaker open -> 404" 'no provider for model mock-fail'
echo "--- usage logged"; bun -e 'const {Database}=require("bun:sqlite");const d=new Database("data/bloodrouter.db",{readonly:true});console.log(JSON.stringify(d.query("SELECT provider,model,api_key_name,status,prompt_tokens,completion_tokens FROM usage_history ORDER BY id").all()))' > /root/.jcode/scratch/usage.json
chk "usage rows" '"provider":"Mock"' < /root/.jcode/scratch/usage.json
chk "usage tokens: passthrough non-stream" '"model":"mock-1","api_key_name":"test","status":"ok","prompt_tokens":3,"completion_tokens":4' < /root/.jcode/scratch/usage.json
chk "usage tokens: passthrough stream (2nd row)" '"status":"ok","prompt_tokens":3,"completion_tokens":4},{"provider":"Mock","model":"mock-1","api_key_name":"test","status":"ok","prompt_tokens":3,"completion_tokens":4}' < /root/.jcode/scratch/usage.json
chk "usage tokens: cross-dialect" '"model":"mock-claude","api_key_name":"test","status":"ok","prompt_tokens":5,"completion_tokens":2' < /root/.jcode/scratch/usage.json
chk "usage status: upstream 500" '"status":"upstream 500"' < /root/.jcode/scratch/usage.json
echo "--- dashboard UI + API"; curl -s $B/ | chk "index html" '<main id=main></main><footer>Built with <a href=https://github.com/anomalyco/blood'
curl -s $B/ | chk "footer credits" 'JokoUI</a> (MIT).</footer><div id=msg></div><script>const $='
J=/root/.jcode/scratch/cj; rm -f $J
curl -s $B/api/providers | chk "unauth -> 401" '"error":"unauthenticated"'
curl -s -c $J -H 'content-type: application/json' $B/api/setup -d '{"password":"smoke-pass-1"}' | chk "setup" '"ok":true'
curl -s -b $J -H 'content-type: application/json' $B/api/login -d '{"password":"wrong-pass"}' | chk "wrong password -> 401" 'wrong password'
curl -s -c $J -H 'content-type: application/json' $B/api/login -d '{"password":"smoke-pass-1"}' | chk "login" '"ok":true'
curl -s -b $J -H 'content-type: application/json' $B/api/providers -d '{"name":"Mock2","base_url":"http://127.0.0.1:9091","api_key":"sk-x","dialect":"openai","models":["mock-2"]}' > /root/.jcode/scratch/p2.json
chk "provider create" '"ok":true,"id":"prov-' < /root/.jcode/scratch/p2.json
P2=$(sed 's/.*"id":"\([^"]*\)".*/\1/' /root/.jcode/scratch/p2.json)
curl -s -b $J -H 'content-type: application/json' $B/api/providers -d '{"id":"'$P2'","name":"Mock2","base_url":"http://127.0.0.1:9091","api_key":"sk-x","dialect":"openai","models":["mock-2"],"priority":7}' | chk "provider update" '"ok":true,"id":"'$P2'"'
curl -s -b $J $B/api/providers | chk "provider list (priority kept, created_at set, api_key masked)" '"id":"'$P2'","name":"Mock2","base_url":"http://127.0.0.1:9091","api_key":"****","dialect":"openai","auth_header":"bearer","models":["mock-2"],"extra_headers":{},"proxy_url":"","priority":7,"is_active":1,"kind":"llm","created_at":"20'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-2","messages":[{"role":"user","content":"hi"}]}' | chk "new provider routes" '"content":"hello from mock-2"'
curl -s -b $J -H 'content-type: application/json' -X DELETE $B/api/providers -d '{"id":"'$P2'"}' | chk "provider delete" '"ok":true'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-2","messages":[{"role":"user","content":"hi"}]}' | chk "deleted provider -> 404" 'no provider for model mock-2'
curl -s -b $J -H 'content-type: application/json' $B/api/providers -d '{"name":"bad","base_url":"http://x","models":"nope"}' | chk "provider validation" 'models (JSON array) required'
curl -s -b $J -H 'content-type: application/json' $B/api/keys -d '{"name":"k2"}' > /root/.jcode/scratch/k2.json
chk "key create (generated)" '"ok":true,"id":"key-' < /root/.jcode/scratch/k2.json
K2=$(curl -s -b $J $B/api/keys | sed 's/.*"key":"\(br-[a-f0-9]*\)","name":"k2".*/\1/')
curl -s -H "Authorization: Bearer $K2" -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "new key works" '"content":"hello from mock-1"'
curl -s -b $J -H 'content-type: application/json' -X DELETE $B/api/keys -d '{"id":"'$(sed 's/.*"id":"\([^"]*\)".*/\1/' /root/.jcode/scratch/k2.json)'"}' | chk "key delete" '"ok":true'
curl -s -H "Authorization: Bearer $K2" -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"mock-1","messages":[{"role":"user","content":"hi"}]}' | chk "deleted key -> 401" 'invalid API key'
curl -s -b $J -H 'content-type: application/json' $B/api/combos -d '{"name":"c2","models":[{"providerId":"prov-mock","model":"mock-1"}]}' | chk "combo create" '"ok":true,"id":"combo-'
curl -s -b $J $B/api/combos | chk "combo list" '"name":"c2","kind":"fallback","models":[{"providerId":"prov-mock","model":"mock-1"}]'
curl -s -H 'Authorization: Bearer br-test123' -H 'content-type: application/json' $B/v1/chat/completions -d '{"model":"c2","messages":[{"role":"user","content":"hi"}]}' | chk "combo routes" '"content":"hello from mock-1"'
curl -s -b $J $B/api/usage | chk "usage endpoint" '"days":['
curl -s -b $J $B/api/usage | chk "usage daily+monthly aggregates" '"months":[{"scope":"20'
curl -s -b $J $B/api/usage?page=2 | chk "usage ?page=2 parsed" '"page":2'
curl -s -b $J $B/api/usage?page=abc | chk "usage bad page -> 1" '"page":1'
curl -s -b $J -c $J -X POST $B/api/logout | chk "logout" '"ok":true'
curl -s -b $J $B/api/providers | chk "after logout -> 401" '"error":"unauthenticated"'
kill $MOCK 2>/dev/null; pkill -f "^\./bloodrouter$" 2>/dev/null
echo "passed=$pass failed=$fail"; [[ $fail -eq 0 ]]
