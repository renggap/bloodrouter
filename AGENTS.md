This is a Blood package (`package.blood` + `.blood` files).
Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Run `blood check` and `blood test` after edits (both auto-sync disk). Toolchain 0.0.28, binary at `~/.blood/bin/blood` (add to PATH).

## Project: bloodrouter

Custom-provider AI gateway (OpenAI/Anthropic dialects, cross-translated) + single-password dashboard on `:20130`. See README.md for behaviour and API.

## Files (request flow)

`server.blood` route table, session cookie, setup/login/logout, limiter -> `gateway.blood` key auth, body parsed **once** (`jparse` -> `plugins_apply` -> `build_upstream` all share the `Value`; combo retries re-parse the stored bytes), model->provider/combo, breaker, upstream request, usage row -> `xlate.blood` per-flight state in `Mutex<Map<u64, Flight>>` (mutated by `remove` + `insert` inside `st.with`, never `get_cloned`), pass-through keeps a capped `tail: Vec<u8>` (grows to 2*`PASS_TAIL`, trimmed to `PASS_TAIL`, O(1) amortized per chunk) or translates line-buffered SSE into `out: Vec<u8>`, usage token capture -> `stream.blood` SSE chunk reshape, `translate.blood` request body conversion. `api.blood` dashboard CRUD (`/api/*`), `ui.blood` one static HTML string, `auth.blood` argon2id, HMAC-SHA256 tokens, API keys, ACL, `db.blood` sqlite schema + CRUD, `json.blood` `std.json.Value` helpers (`jstr/jint/jarr/jobj/jput/jset/jget`).

## Conventions

- Errors to clients: `json_err(status, msg)` in `server.blood`/`api.blood` -> `{"error":"..."}`. Never hand-concat JSON.
- Secrets leaving the process: provider `api_key` masked via `mask_key` in `api.blood` list and usage rows. Keep it that way on any new endpoint.
- Password/session: `kv_set_if_absent` for first setup (409 if exists), token = `exp_hex.hmac_sha256(secret, exp_hex)`. Login limiter is global (`LIMITER_KEY="_"`), 5 fails -> 15 min lock, cleared on success.
- Provider updates: blank `api_key` keeps stored key, `created_at` preserved. Upstream URL = `join_upstream_url(base_url, route, dialect)`; strip trailing `/` on save.
- Upstream status >= 400: body passes through verbatim (xlate `xlate_chunk`), do not translate error bodies.
- Checker quirk (0.0.28): after moving a field out of a struct in an `else` branch, `..move s` is rejected (`use_after_move`), and a loop init `st = f.o2c` is a *borrow*, not a move. Destructure the whole struct once (`let Flight { a, b, .. } = move f`) and rebuild it per branch; put per-field loops in helper fns that take the state by `move` (see `xlate_stream` -> `o2c_lines`/`c2o_lines`). `for x in move vec` drains a Vec; `remove(0)` in a loop is O(n^2).
- Property tests exist for every bug in git history (`page_of_query`, `join_upstream_url`, `split_pin`, `combo_pick`, `mask_key`, `semver_cmp`, `jset`, pass-stream chunking invariance + tail cap). Add one with every bug fix.
- `ponytail:` comments mark deliberate shortcuts with the upgrade path. Keep them when touching that code.
- Dash UI is a JS string in `ui.blood` (`join_str` of parts). Inline JS only, no build step, no deps. Theme: `html.dark` / `html.light` class, persisted in `localStorage.theme`.
- Tests: `test "..."` blocks in `.blood` files (46). e2e `bash test/e2e.sh` = `test/smoke.sh` (bun mock upstream + curl, isolated instance on `:20995` with db in `$OUT` = `${TMPDIR:-/tmp}/bloodrouter-test` via `BLOODROUTER_DB`/`PORT`, never touches `data/` or the systemd service) then `bun test/ui.ts` / `bun test/ui-plugins.ts <base>` on that seeded db, then `bun test/ui6.ts <base> <pw>` on a **fresh** db (e2e.sh wipes `$OUT`'s db and restarts first: ui6 counts exactly the 3 providers it creates). `BR_BIN=<path>` picks the binary under test (default `./target/bloodrouter`). **Never `blood build -o bloodrouter`**: the repo root binary is the systemd `ExecStart` path in prod, a build there arms the next restart with untested code. Always `-o target/bloodrouter`. `bun test/shots.ts` = screenshots to `$SHOTS`. `bash test/footprint.sh` = heap numbers for the README Footprint table (600 streamed @ 50 on the isolated instance, `Pss_Anon` via smaps_rollup; rerun and update README when the hot path changes). Run `blood check` before any e2e: a broken `ui.blood` string silently serves the old JS otherwise.
- Release: bump `version` in `package.blood` AND `pub const VERSION` in `update.blood` together (release.sh refuses a mismatch, smoke asserts `/api/update/check` reports it). Then `scripts/release.sh vX.Y.Z` (tag must equal `package.blood` version; publishes `bloodrouter-linux-x86_64` + `SHA256SUMS`; consumed by `install.sh` and the in-app updater). Never `git push`/release without explicit permission.
- Local prod deploy (after e2e green, with permission): `sudo cp -a bloodrouter bloodrouter.prev && sudo systemctl stop bloodrouter && sudo cp target/bloodrouter bloodrouter && sudo systemctl start bloodrouter`; verify `systemctl is-active`, `curl :20130/` = 200, one non-stream + one stream request, usage row in `usage_history`. Rollback: `sudo cp -a bloodrouter.prev bloodrouter && sudo systemctl restart bloodrouter`.
- Hardcoded: port 20130, `data/bloodrouter.db`, caps in `package.blood`. No env config by design.
