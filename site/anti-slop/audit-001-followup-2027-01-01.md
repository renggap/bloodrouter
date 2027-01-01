# Follow-up: audit-001 (all 17 findings executed)

Date: 2027-01-01. Scope: `site/styles.css`, `site/ui.blood`, `site/content.blood`. Built with `scripts/site.sh build`, checked with `bun site/audit.ts target/site-dist` (83/83), `bun site/verify.ts target/site-dist` (40/40), the trusted-key and geometry probes from the audit, and the after-screenshots in `target/antislop-shots-after/` (7, both themes, 1280 and 390 px).

Not deployed. `scripts/site.sh deploy` was not run (network blocked from this host), so `bloodrouter.pages.dev` still serves the pre-fix build, including the 0.1.10 version drift.

## HIGH

| # | Finding | Fix | Evidence |
|---|---------|-----|----------|
| 1 | Tablists unreachable by keyboard (roving `tabindex=-1`, no arrow handler) | Every `role=tab` now `tabindex=0` (all tabs in Tab order). Tap runtime untouched (click-only by design). | `tabindex="-1"` count in `index.html`: 0. Trusted Tab reaches "Manual" as the 12th stop; Tab from a tab goes to its Copy button, then "Read the docs". |
| 2 | Hidden theme button focusable; both icons shown | `styles.css` components layer: `[data-theme-btn="light"], :root[data-theme="light"] [data-theme-btn="dark"] { display: none }`, light button `inline-flex` only under `[data-theme="light"]`. Moved from `@layer base`, where `.btn--icon { display: inline-flex }` beat it. | Dark (unset): sun `display: none`, moon `flex` at 334-370 px. Light: moon `none`, sun `flex`. Exactly one visible per theme in every after-shot. Note: the audit's proposed `:root:not([data-theme="light"])` rule hid the moon in dark mode and showed both in light; the shipped rule is the correct pair. |
| 3 | Wordmark collides with nav at 390 px | Header tightened at <= 440 px: `.nav a` padding 5px, wordmark 15px with 24px mark, gap 6px. Plus fix 2 removes the duplicate button. No nav link hidden (`audit.ts` "Docs and Changelog reachable at 390" stays load-bearing). | Wordmark 20-133, nav 189-370 (Docs 189, Changelog 229, GitHub 302, theme button 334). Container 20-370. No overlap. |
| 4 | Docs quick-start, code and Copy clipped at the right edge | `.prose li > .code, .prose p > .code { min-width: 0; max-width: 100% }`; `overflow-x: clip` on `.prose` kept as the safety net, `.code` scrolls inside. | Prose children end at the prose right edge at 1280 and 390 px. `docs-dark-390.png`: Copy button fully visible on every block. |
| 5 | Tables clip column 2 at 390 px | At `max-width: 560px` the first cell wraps (`white-space: normal; overflow-wrap: anywhere`). | `docs-dark-390.png`: Fields table shows name, base_url, dialect wrapped with the Meaning column visible. Endpoints table shows all three columns. |
| 6 | Version drift 0.1.10 vs 0.1.11; no v0.1.11 entry | `content.blood`: `VERSION = "0.1.11"`, v0.1.11 changelog entry (streaming timeout, 16 MiB body cap, the site). | Dist: `0.1.11` x12, `0.1.10` x1 (the v0.1.10 history entry). Trust row and footer show v0.1.11. Footprint numbers match the README table. |

## MEDIUM

| # | Finding | Fix | Evidence |
|---|---------|-----|----------|
| 7 | Hero glow bleeds into the header; red `--drop` as decoration | Single green radial, pseudo clipped to the hero (`overflow: clip` on `.hero`, glow positioned from the top edge). | `home-dark-desktop.png`: header band is flat, glow starts below it. Same in light. |
| 8 | Six identical feature cards, no hierarchy | `#features .card:first-child { grid-column: span 2 }` on desktop. | Card boxes: 729x214, 355x214, then four 355 px cards. "Custom providers only" leads. |
| 9 | Lucide-look icon set, no reason | Reason written above `icon()` in `ui.blood`: hand-drawn in the dashboard's 1.8 px stroke so site and product read as one set. | `ui.blood:6-7`. |
| 10 | Uppercase tracked `ON THIS PAGE`, no reason | Reason next to the rule: a TOC label is the one place a small tracked label earns its space; kept. | `styles.css` near `.toc__title`. |
| 11 | Numbered step circles on the top border | Pass with reason: three real sequential steps, the number is informational. Circles no longer share the CTA lime (see 12). | After-shots: step numbers on grey tiles. |
| 12 | Accent dose: lime on 12 surfaces | Dropped from `.card__icon` (now `--panel-2`) and from the `.callout` left stripe (removed; the label word carries it). Remaining: primary CTA, focus ring, trust dots, stat values, diagram. | `home-dark-desktop.png`: icon tiles grey, "Measured" callout has no stripe. |

## LOW

| # | Finding | Fix | Evidence |
|---|---------|-----|----------|
| 13 | `.panel[tabindex=0]` adds Tab stops on non-interactive divs | `tabindex` removed from `panel()`. | Probe: `panels with tabindex=0: 0`. |
| 14 | No `:disabled` rules | `.btn:disabled, .tab:disabled { opacity: 0.5; pointer-events: none }` and `.code__copy:disabled`. Nothing is disabled today; the lock is in place for when one is. | `styles.css:128,148`. |
| 15 | Hover without active on tabs, nav, copy, summary | `:active` on `.tab` and `.code__copy` (translate 1px), `.nav a`, `.toc a`, `.footer a` (opacity 0.7), `.faq summary` (panel-2 background). | `styles.css:147,157,189,208`. Touch users get pressed feedback. |
| 16 | Dark default, no reason | Written above `:root`: developer gateway, dark-first dashboard, the product is the reference. | `styles.css:1-4`. |
| 17 | `Inter` in the stack, no reason | Written: system stack first (San Francisco, Segoe), Inter as the fallback where neither exists. | `styles.css` near `--font-sans`. |

## Regressions checked

- `audit.ts` 83/83, `verify.ts` 40/40 after the final build.
- Keyboard (trusted CDP keys): skip link first, 12 Tab stops to "Manual", Enter and Space toggle `<summary>`, Enter on theme button flips `data-theme`, Enter on Copy shows "Copied".
- Light theme: same layout, sun icon in the header, glow clipped.

## Not checked

- Deployed pages.dev (network blocked). Redeploy needed.
- Firefox and Safari (headless Chrome only).
- Screen-reader announcements (ARIA inspected in DOM).
