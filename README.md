<p align="center">
  <img src="assets/banner.svg" alt="bloodrouter — Custom-provider AI gateway built with Blood" width="100%">
</p>

# bloodrouter

AI gateway for **custom providers only**: any OpenAI- or Anthropic-compatible endpoint you point it at.
100% [Blood](https://github.com/anomalyco/blood) 0.0.26. Single password, dashboard on `:20130`.

> [!NOTE]
> **Tiny footprint.** 7.6 MB binary, single thread, **18 MB RSS idle, unchanged after 600 streamed requests at 50 concurrency**. Runs on the smallest VPS. See [Footprint](#footprint).

## What it does

- `/v1/chat/completions` (OpenAI) and `/v1/messages` (Anthropic): routed to a provider by `model`.
- Cross-dialect: an OpenAI client can hit an Anthropic provider and vice versa (stream + non-stream, tools).
  Upstream error bodies (status >= 400) pass through verbatim.
- Combos: a named ordered fallback list `{providerId, model}`; circuit breaker opens a provider for 60s after 3 consecutive 5xx/transport failures.
- API keys (`br-<hex>`) for clients, optional ACL `{"providers":[id],"combos":[name],"kinds":["llm"]}` (empty = allow all); usage logged with prompt/completion tokens.
- Dashboard at `/`: Home (base URL, endpoints, ready-to-copy curl + OpenAI/Anthropic SDK snippets with your first key), providers (add/edit/delete with a **Test provider** probe), keys, combos, usage (KPIs + per-day and per-month charts, last 1000 requests paged). Setup sets the password on first visit; dark/light theme toggle.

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

From source (needs [Blood](https://github.com/anomalyco/blood) 0.0.26):

```
blood build -o bloodrouter && ./bloodrouter
```

No env config. Port, data path and caps are hardcoded (`server.blood`, `package.blood`).

## Footprint

One binary, one thread, one SQLite file. Built to sit on the smallest VPS without being the reason you upgrade it.

| Metric         | Value                                                                              |
|----------------|------------------------------------------------------------------------------------|
| Binary         | 7.6 MB, dynamically linked ELF (glibc `libm` only), no runtime to install          |
| Threads        | 1                                                                                  |
| RSS idle       | 18 MB                                                                              |
| RSS under load | 18 MB, unchanged after 600 streamed requests at 50 concurrency                     |
| RSS peak       | 83 MB during startup and bursts only, returns to idle afterwards                   |
| Disk           | one SQLite file, `data/bloodrouter.db`. Usage history capped at 1000 rows; daily and monthly aggregates are permanent and tiny |
| Dependencies   | none beyond libc. No Redis, no DB server, no Node, no container                     |
| Config         | none. No env vars; port, paths and caps are hardcoded                              |

Measured with 600 streamed `/v1/chat/completions` requests at 50 concurrent, RSS sampled at idle and after the run: identical. Streamed responses are translated chunk by chunk (`xlate_stream`), so memory per request stays flat regardless of response length. Non-stream responses are buffered, bounded by upstream body size.

> Numbers above are from the project's reference VPS benchmark. Idle RSS may differ by a few MB with a different libc or kernel page size.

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
| GET/POST/DELETE | `/api/keys`, `/api/combos` | same shape (`KeyRow`, `ComboRow`); key auto-generated when blank; `/api/keys` POST updates `name`/`acl`/`is_active` on existing `id` |
| GET    | `/api/usage?page=N`    | `{days, months:[{scope,value:JSON{p,c,n}}], recent:[UsageRow], total, page}`. Daily and monthly (12) aggregates are permanent; `recent` keeps the last 1000 requests, 25 per page (`api_key` masked, `status` `ok` or `upstream <code>`) |

Gateway (`Authorization: Bearer br-...`): `/v1/chat/completions`, `/v1/messages`, `/v1/models`. `/v1/responses` answers 501. Anthropic SDK: pass the key as `auth_token`, not `api_key` (the SDK puts `api_key` in `x-api-key`, which the gateway does not read).

## Test

```
blood check
blood test         # 19 unit (auth, json, stream, translate, xlate)
bash test/smoke.sh # e2e: bun mock upstream + curl, 61 checks, exit 1 on any failure
bash test/smoke.sh; (./bloodrouter &); sleep 1; bun test/ui.ts   # dashboard via headless chrome CDP (after smoke seeded the db)
```

Smoke needs `bun` and `curl`, writes logs to `$OUT` (default `${TMPDIR:-/tmp}/bloodrouter-test`), wipes `data/bloodrouter.db` and needs port 20130 free (`systemctl stop bloodrouter` first).

## Layout

`install.sh` one-line installer (release download, checksum, systemd unit). `scripts/release.sh` publishes a GitHub release (`bloodrouter-linux-x86_64` + `SHA256SUMS`) that the installer and the in-app updater both consume.

`server.blood` routes/session, `auth.blood` argon2id + HMAC-SHA256 session tokens + API keys/ACL, `db.blood` sqlite schema + CRUD,
`gateway.blood` routing/breaker/upstream request, `xlate.blood` per-flight response translation + usage, `stream.blood`/`translate.blood` dialect conversion,
`api.blood` dashboard CRUD, `ui.blood` single static page, `json.blood` Value helpers.

## Credits

Built with [Blood](https://github.com/anomalyco/blood). Dashboard styling after [JokoUI](https://github.com/rayasabari/joko-ui) (MIT).

## Not built

Images/audio, round-robin combos, cost tracking, per-IP login limit (limiter is global, `http.RequestMeta` exposes no peer addr on 0.0.26), blood-web client.
