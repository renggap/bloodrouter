This is a Blood package (`package.blood` + `.blood` files).
Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Run `blood check` and `blood test` after edits (both auto-sync disk). Toolchain 0.0.28, binary at `~/.blood/bin/blood` (add to PATH).

## Project: bloodrouter

Custom-provider AI gateway (OpenAI/Anthropic dialects, cross-translated) + single-password dashboard on `:20130`. See README.md for behaviour and API.

## Files (request flow)

`server.blood` route table, session cookie, setup/login/logout, limiter -> `gateway.blood` key auth, model->provider/combo, breaker, upstream request, usage row -> `xlate.blood` per-flight state in `Mutex<Map<u64, Flight>>`, pass-through or translate, usage token capture -> `stream.blood` SSE chunk reshape, `translate.blood` request body conversion. `api.blood` dashboard CRUD (`/api/*`), `ui.blood` one static HTML string, `auth.blood` argon2id, HMAC-SHA256 tokens, API keys, ACL, `db.blood` sqlite schema + CRUD, `json.blood` `std.json.Value` helpers (`jstr/jint/jarr/jobj/jput/jget`).

## Conventions

- Errors to clients: `json_err(status, msg)` in `server.blood`/`api.blood` -> `{"error":"..."}`. Never hand-concat JSON.
- Secrets leaving the process: provider `api_key` masked via `mask_key` in `api.blood` list and usage rows. Keep it that way on any new endpoint.
- Password/session: `kv_set_if_absent` for first setup (409 if exists), token = `exp_hex.hmac_sha256(secret, exp_hex)`. Login limiter is global (`LIMITER_KEY="_"`), 5 fails -> 15 min lock, cleared on success.
- Provider updates: blank `api_key` keeps stored key, `created_at` preserved. Upstream URL = `join_upstream_url(base_url, route, dialect)`; strip trailing `/` on save.
- Upstream status >= 400: body passes through verbatim (xlate `xlate_chunk`), do not translate error bodies.
- `ponytail:` comments mark deliberate shortcuts with the upgrade path. Keep them when touching that code.
- Dash UI is a JS string in `ui.blood` (`join_str` of parts). Inline JS only, no build step, no deps. Theme: `html.dark` / `html.light` class, persisted in `localStorage.theme`.
- Tests: `test "..."` blocks in `.blood` files (34). e2e `bash test/e2e.sh` = `test/smoke.sh` (bun mock upstream + curl, isolated instance on `:20995` with db in `$OUT` = `${TMPDIR:-/tmp}/bloodrouter-test` via `BLOODROUTER_DB`/`PORT`, never touches `data/` or the systemd service) then `bun test/ui.ts` / `bun test/ui-plugins.ts <base>` on that seeded db, then `bun test/ui6.ts <base> <pw>` on a **fresh** db (e2e.sh wipes `$OUT`'s db and restarts first: ui6 counts exactly the 3 providers it creates). `BR_BIN=<path>` picks the binary under test (default `./target/bloodrouter`). **Never `blood build -o bloodrouter`**: the repo root binary is the systemd `ExecStart` path in prod, a build there arms the next restart with untested code. Always `-o target/bloodrouter`. `bun test/shots.ts` = screenshots to `$SHOTS`. Run `blood check` before any e2e: a broken `ui.blood` string silently serves the old JS otherwise.
- Release: bump `version` in `package.blood` AND `pub const VERSION` in `update.blood` together (release.sh refuses a mismatch, smoke asserts `/api/update/check` reports it). Then `scripts/release.sh vX.Y.Z` (tag must equal `package.blood` version; publishes `bloodrouter-linux-x86_64` + `SHA256SUMS`; consumed by `install.sh` and the in-app updater). Never `git push`/release without explicit permission.
- Hardcoded: port 20130, `data/bloodrouter.db`, caps in `package.blood`. No env config by design.
