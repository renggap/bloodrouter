<p align="center">
  <img src="assets/banner.svg" alt="bloodrouter — Custom-provider AI gateway built with Blood" width="100%">
</p>

# bloodrouter

AI gateway for **custom providers only**: any OpenAI- or Anthropic-compatible endpoint you point it at.
100% [Blood](https://github.com/anomalyco/blood) 0.0.30. Single password, dashboard on `:20130`.

> [!NOTE]
> **Tiny footprint.** 9.9 MB binary, single thread, **3.5 MB heap idle, 5.5 MB after 600 streamed requests at 50 concurrency** (all 200). Runs on the smallest VPS. See [Footprint](#footprint).

## What it does

- `/v1/chat/completions` (OpenAI) and `/v1/messages` (Anthropic): routed to a provider by `model`.
- Cross-dialect: an OpenAI client can hit an Anthropic provider and vice versa (stream + non-stream, tools).
  Upstream error bodies (status >= 400) pass through verbatim.
- Combos: a named list of `{providerId, model, weight?}` steps. `kind` = `fallback` (first step, then next on failure), `round-robin` (start rotates each request) or `weighted` (start picked randomly by per-step `weight`, default 1); the remaining steps always serve as fallbacks. Circuit breaker opens a provider for 60s after 3 consecutive 5xx/transport failures.
- API keys (`br-<hex>`) for clients, optional ACL `{"providers":[id],"combos":[name],"kinds":["llm"]}` (empty = allow all); optional monthly token budget (`max_tokens`, prompt + completion, resets on the 1st; 0 = unlimited, enforced before the upstream call so an over-budget key gets `429` + `Retry-After` instead of a bill) and expiry (`expires_at`, ISO 8601 UTC (`YYYY-MM-DDTHH:MM:SSZ`); an expired key gets `401`). Usage logged with prompt/completion tokens.
- Dashboard at `/`: Home (base URL, endpoints, ready-to-copy curl + OpenAI/Anthropic SDK snippets with your first key), providers (add/edit/delete with a **Test provider** probe), keys, combos, plugins, usage (KPIs + per-day and per-month charts, last 1000 requests paged). Setup sets the password on first visit; dark/light theme toggle.
- Plugins (dashboard toggles, `GET/POST /api/plugins`): agent skills (Ponytail, Caveman, RTK) prepended to the `system` prompt of every proxied request, in both dialects, with a variant selector. Loop Guard (on/off) appends a `[ROUTER NOTE]` correction to the last message when the history repeats a tool call or text loop. Circuit Breaker is a switch too (default on, same behaviour as before).

## Install

One line, Linux x86_64 with systemd (prebuilt binary, no toolchain needed):

```
curl -fsSL https://raw.githubusercontent.com/renggap/bloodrouter/main/install.sh | sudo sh
```

Downloads the latest GitHub release, verifies its SHA-256, installs to `/usr/local/bin/bloodrouter`, writes a systemd unit (data in `/var/lib/bloodrouter/data/`), starts it and prints the dashboard URL: `http://<host>:20130`. Open it and set the password on first visit.

Pin a version with `sudo VERSION=v0.1.2 sh install.sh`. Upgrading is the same command again: the binary is replaced and the service restarted, data is kept.

Manual / no systemd:

```
curl -L -o bloodrouter https://github.com/renggap/bloodrouter/releases/latest/download/bloodrouter-linux-x86_64
chmod +x bloodrouter && ./bloodrouter        # data/bloodrouter.db next to the binary, :20130
```

From source (needs [Blood](https://github.com/anomalyco/blood) 0.0.30; `workspace.blood` pins it, so `blood` dispatches 0.0.30 even if another version is the global default):

```
blood pkg update   # once after a clone or a toolchain bump: re-locks the stdlib deps to the pinned tag
blood build -o target/bloodrouter && ./target/bloodrouter
```

Never `blood build -o bloodrouter` at the repo root: that path is the systemd binary in prod.

No env config. Port, data path and caps are hardcoded (`server.blood`, `package.blood`).

## Footprint

One binary, one thread, one SQLite file. Built to sit on the smallest VPS without being the reason you upgrade it.

| Metric         | Value                                                                              |
|----------------|------------------------------------------------------------------------------------|
| Binary         | 9.9 MB, dynamically linked ELF (glibc `libm` only), no runtime to install          |
| Threads        | 1                                                                                  |
| Heap idle      | 3.5 MB (`Pss_Anon`; RSS 11.5 MB incl. the binary and libc mapped from disk)       |
| Heap under load| 5 MB peak during 600 streamed requests at 50 concurrency, 5.5 MB after             |
| Disk           | one SQLite file, `data/bloodrouter.db`. Usage history capped at 1000 rows; daily and monthly aggregates are permanent and tiny |
| Dependencies   | none beyond libc. No Redis, no DB server, no Node, no container                     |
| Config         | none. No env vars; port, paths and caps are hardcoded                              |

Measured with `bash test/footprint.sh`: isolated instance, mock upstream, 600 streamed `/v1/chat/completions` at 50 concurrent, heap sampled every 50 ms via `/proc/<pid>/smaps_rollup`. The +2 MB after the run is SQLite's page cache filling with the 600 usage rows (bounded by SQLite's default cache size), not per-request growth: streamed responses are translated chunk by chunk (`xlate_stream`, per-chunk state moves, no clones) and pass-through keeps only an 8 KB tail per flight, so memory per request stays flat regardless of response length. Non-stream responses are buffered, bounded by upstream body size.

> Numbers from `test/footprint.sh` on the reference VPS (Linux x86_64, glibc). Heap may differ by a few hundred KB with a different libc; RSS by the binary size.

## API (session cookie, same as dashboard)

| Method | Path                   | Body                                                                                   |
|--------|------------------------|----------------------------------------------------------------------------------------|
| GET    | `/api/ready`           | `{ok, setup}` (`setup:false` once a password exists)                                   |
| POST   | `/api/setup`           | `{password}`; 409 if already set up                                                    |
| POST   | `/api/login`           | `{password}`; 5 wrong attempts lock for 15 min, reset on success                       |
| POST   | `/api/logout`          |                                                                                        |
| GET    | `/api/me`              | session check                                                                          |
| GET    | `/api/providers`       | `{items:[ProviderRow]}` with `api_key` masked (`sk-a...wxyz`, `****` if 8 chars or less) |
| POST   | `/api/providers`       | `ProviderRow` (omit `id` to create). Blank `api_key` on update keeps the stored key. `base_url` trailing `/` stripped; `/v1`..`/v4` suffix not doubled. `dialect` `openai`\|`anthropic`, `auth_header` `bearer`\|`x-api-key`, `models` JSON array. |
| DELETE | `/api/providers`       | `{"id"}`                                                                               |
| GET/POST/DELETE | `/api/keys`, `/api/combos` | same shape (`KeyRow`, `ComboRow`); key auto-generated when blank; `/api/keys` POST updates `name`/`acl`/`is_active`/`max_tokens`/`expires_at` on existing `id` (blank `key` keeps the stored one); `GET /api/keys` adds `used: {id: tokens this month}` |
| GET    | `/api/usage?page=N`    | `{days, months:[{scope,value:JSON{p,c,n}}], recent:[UsageRow], total, page}`. Daily and monthly (12) aggregates are permanent; `recent` keeps the last 1000 requests, 25 per page (`api_key` masked, `status` `ok` or `upstream <code>`) |

Gateway (`Authorization: Bearer br-...`): `/v1/chat/completions`, `/v1/messages`, `/v1/models`. `/v1/responses` answers 501. When several providers list the same model, pin one with `Name/model` (exact provider name, e.g. `OpenRouter/glm-5.4`); the prefix is stripped before upstream and bare names keep the default route. Anthropic SDK: pass the key as `auth_token`, not `api_key` (the SDK puts `api_key` in `x-api-key`, which the gateway does not read).

## Test

```
blood check
blood test         # 56 unit (49 root + 7 site: auth, json, stream, translate, xlate, plugins, gateway; incl. property tests)
bash test/e2e.sh   # everything: smoke (112 checks), dashboard ui.ts / ui-plugins.ts on the seeded db, ui6.ts on a fresh db, via headless chrome CDP
bash test/footprint.sh  # heap idle/peak/after under 600 streamed requests at 50 concurrency (isolated instance)
```

Smoke needs `bun`, `curl` and `google-chrome`. Everything runs on an isolated instance: port `20995`, db in `$OUT` (default `${TMPDIR:-/tmp}/bloodrouter-test`) via `BLOODROUTER_DB`/`PORT`. It never touches `data/bloodrouter.db` or the systemd service on `:20130`. (Before 0.1.4 the smoke script wiped `data/` and killed `./bloodrouter` by name; running it on the live box deleted the production db.)

## Layout

`install.sh` one-line installer (release download, checksum, systemd unit). `scripts/release.sh` publishes a GitHub release (`bloodrouter-linux-x86_64` + `SHA256SUMS`) that the installer and the in-app updater both consume.

`server.blood` routes/session, `auth.blood` argon2id + HMAC-SHA256 session tokens + API keys/ACL, `db.blood` sqlite schema + CRUD,
`gateway.blood` routing/breaker/upstream request, `xlate.blood` per-flight response translation + usage, `stream.blood`/`translate.blood` dialect conversion,
`api.blood` dashboard CRUD, `ui.blood` single static page, `json.blood` Value helpers.

## Credits

Built with [Blood](https://github.com/anomalyco/blood). Dashboard styling after [JokoUI](https://github.com/rayasabari/joko-ui) (MIT).

## License

MIT, see [LICENSE](LICENSE). Website: <https://bloodrouter.pages.dev> (source in `site/`, `scripts/site.sh build|deploy`).

## Not built

Images/audio, USD cost tracking (per-key token budgets and expiry are built; `usage_history.cost` stays 0 as no price table exists), per-IP login limit (limiter is global, `http.RequestMeta` exposes no peer addr), dashboard as a blood-web app (it is one hand-written JS string in `ui.blood`; only the marketing site uses blood-web).
