# bloodrouter.pages.dev

Static marketing site for bloodrouter, built with [blood-web](https://github.com/anomalyco/blood-web) (`web` + `web.build`, Tier 0/1, 0 B WASM, 1420 B of tap JS). Deployed to Cloudflare Pages at `https://bloodrouter.pages.dev`.

## Files

| File | What |
|---|---|
| `main.blood` | build entry. Reads `../package.blood`, fails if its version differs from `content.VERSION`. `out_dir` = first CLI arg, else `../target/site-dist`. |
| `content.blood` | all copy: `VERSION`, `INSTALL_CMD`, features, FAQ, endpoints, changelog. Hand-maintained. |
| `pages.blood` | home page (hero, trust row, diagram, install tabs, screenshots, features, client tabs, footprint, FAQ, CTA). |
| `docs.blood` | `/docs/`: sticky TOC, quick start, providers, combos, keys, clients, endpoints, plugins, operations, troubleshooting, FAQ. |
| `changelog.blood` | `/changelog/` from `content.changelog()`. |
| `ui.blood` | shared layout: `page_head`, `header`, `theme_buttons`, `footer`, `code_block` (Copy), `tab`/`panel`, icons, `json_ld`. |
| `extra.blood` | `404`, `llms.txt`, `site.webmanifest`. |
| `content_tests.blood` | drift guards: site `VERSION` == `package.blood` == `update.VERSION`; `INSTALL_CMD` == the usage line in `install.sh`. |
| `styles.css` | tokens: `--bg #111827`, `--acc #bef264`, system fonts, `html[data-theme]` light/dark. |
| `public/` | `logo.svg`, `og.png`, `shot-*.png` (committed, so the build needs no browser). |
| `js/blood-tap.min.js` | vendored tap runtime (copied into dist by `web.build`). |
| `serve.blood` | static preview on `:20997` (also serves the dist to the tools below on a scratch port). |
| `cdp.blood` | headless chrome over the DevTools protocol (`Runtime.evaluate`, keys, screenshots); shared by the three tools. |
| `verify.blood` | checks on the built dist: links, one h1, exactly one canonical, og:image, JSON-LD, 404 noindex, sitemap, theme, tabs, copy, FAQ, TOC, no console errors. 44 checks. |
| `audit.blood` | UI checklists: contrast per theme, tap targets, overflow, reduced motion, lang, headings, alt, focus rings, 390px nav, 200% zoom. 83 checks. |
| `antislop_shots.blood` | full-page shots both themes + keyboard paths into `target/antislop-shots/`. |
| `shots.blood` | regenerates `public/shot-*.png` from an isolated instance on `:20995` (mock upstream, scratch db; the mock, seed and backdate steps stay `bun test/*`). |
| `../scripts/site.sh` | `build \| preview \| shots \| verify \| audit \| test \| deploy`. |

## Workflow

```sh
scripts/site.sh build     # blood build site.main -o target/site-build && ./target/site-build target/site-dist
scripts/site.sh preview   # http://127.0.0.1:20997
scripts/site.sh verify    # ./target/site-verify target/site-dist (44 checks)
scripts/site.sh audit     # ./target/site-audit target/site-dist (83 checks)
scripts/site.sh test      # (cd site && blood test)
scripts/site.sh shots     # dashboard screenshots (needs ./target/bloodrouter + bun + google-chrome)
scripts/site.sh deploy    # wrangler pages deploy (ask first)
```

Rules: never `blood build -o bloodrouter` at the repo root (prod binary path). Bump `VERSION` in `content.blood` together with `package.blood` and `update.blood`. Changelog is hand-written, no git log scraping.
