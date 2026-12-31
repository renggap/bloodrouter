// UI audit (ui-audit checklists) on the built site: contrast, tap targets, headings, focus, lang, alt, reduced motion,
// overflow, touch nav. Usage: bun site/audit.ts <dist-dir>. Prints ok/FAIL per check and exits 1 on any FAIL.
import { spawnSync } from "child_process";
const dist = process.argv[2] ?? "target/site-dist";
const PORT = 9341, PROF = `${require("os").tmpdir()}/bloodrouter-site-audit-prof`;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
spawnSync("rm", ["-rf", PROF]);
const types: Record<string, string> = { html: "text/html; charset=utf-8", css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png" };
const srv = Bun.serve({ port: PORT, hostname: "127.0.0.1", fetch: async req => {
  let p = new URL(req.url).pathname, f = dist + p; if (p.endsWith("/")) f += "index.html";
  let b = await Bun.file(f).arrayBuffer().catch(() => null);
  if (!b && !p.endsWith("/")) { b = await Bun.file(f + "/index.html").arrayBuffer().catch(() => null); if (b) return Response.redirect(req.url + "/", 301); }
  if (!b) return new Response(await Bun.file(dist + "/404.html").arrayBuffer(), { status: 404, headers: { "content-type": types.html } });
  return new Response(b, { headers: { "content-type": types[f.split(".").pop() ?? ""] ?? "application/octet-stream" } });
}});
const base = `http://127.0.0.1:${PORT}`;
const chrome = Bun.spawn(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=9342", "--window-size=1280,900", "--user-data-dir=" + PROF, "about:blank"], { stdout: "ignore", stderr: "ignore" });
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? "ok   " : "FAIL ") + m); c ? pass++ : fail++; };
// Runs `expr` in the page; returns JSON. Repeats the expression's own JSON.stringify so complex values survive.
const EV = (send: any, ev: any) => async (expr: string) => JSON.parse(await ev(`JSON.stringify(${expr})`));
try {
  let targets: any;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch("http://127.0.0.1:9342/json")).json(); break; } catch { await sleep(100); } }
  const ws = new WebSocket(targets.find((t: any) => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map<number, (v: any) => void>();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } };
  const send = (method: string, params: any = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr: string) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text + " " + (r.result.exceptionDetails.exception?.description ?? "")); return r.result.result.value; };
  const j = EV(send, ev);
  const go = async (path: string) => { await send("Page.navigate", { url: base + path }); for (let i = 0; i < 50; i++) { if (await ev("document.readyState==='complete'?1:0")) break; await sleep(100); } await sleep(150); };
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const PAGES = ["/", "/docs/", "/changelog/", "/404.html"];
  const THEMES = ["dark", "light"];
  // In-page helpers (contrast math per WCAG 2.x, effective bg walk for transparency).
  const HELPERS = `
    window.__lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    window.__ratio = (a, b) => { const [l1, l2] = [__lum(a), __lum(b)].sort((x, y) => y - x); return (l1 + 0.05) / (l2 + 0.05); };
    window.__parse = s => { const m = s.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { rgb: [p[0], p[1], p[2]], a: p.length > 3 ? p[3] : 1 }; };
    window.__effBg = el => { let e = el; while (e && e !== document.documentElement) { const p = __parse(getComputedStyle(e).backgroundColor); if (p && p.a > 0.99) return p.rgb; if (p && p.a > 0) { const behind = __effBg(e.parentElement); if (behind) return p.rgb.map((c, i) => c * p.a + behind[i] * (1 - p.a)); } e = e.parentElement; } return [17, 24, 39]; };
    window.__bad = (root, min) => { const out = []; for (const el of (root || document.body).querySelectorAll('*')) { if (el.closest('[hidden]') || el.closest('.skip') || el.closest('[data-theme-btn]')) continue; const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue; const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue; const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()); if (!hasText) continue; const fg = __parse(cs.color); if (!fg || fg.a < 1) continue; const ratio = __ratio(fg.rgb, __effBg(el)); if (ratio < min) out.push({ tag: el.tagName.toLowerCase(), cls: el.className?.baseVal ?? el.className ?? '', text: el.textContent.trim().slice(0, 30), ratio: +ratio.toFixed(2), color: cs.color }); } return out; };
    window.__targets = () => [...document.querySelectorAll('a[href], button, summary, [role=tab], input')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && !e.closest('[hidden]') && getComputedStyle(e).display !== 'none'; }).map(e => { const r = e.getBoundingClientRect(); return { tag: e.tagName.toLowerCase(), cls: (e.className?.baseVal ?? e.className ?? '').toString().slice(0, 30), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, text: (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24) }; }).filter(t => t.w < 44 || t.h < 44).map(t => ({ ...t, area: +(t.w * t.h).toFixed(0) }));
    window.__skip = () => { document.activeElement?.blur(); return new Promise(res => { const onKey = () => { document.removeEventListener('keydown', onKey); setTimeout(() => res({ focused: document.activeElement?.className?.toString() ?? document.activeElement?.tagName, left: document.activeElement?.getBoundingClientRect().left }), 50); }; document.addEventListener('keydown', onKey); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); setTimeout(() => res({ focused: 'timeout' }), 800); }); };
    window.__hasReducedMotion = () => { const walk = rules => [...rules].some(r => r.conditionText?.includes('prefers-reduced-motion') || (r.cssRules ? walk(r.cssRules) : false)); return [...document.styleSheets].some(s => { try { return walk(s.cssRules) } catch { return false } }); };
    1`;
  const loadHelpers = async () => { await ev(HELPERS); };
  // A. Per page, per theme: contrast (text >= 4.5, large text >= 3), tap targets, overflow, reduced-motion
  for (const p of PAGES) for (const theme of THEMES) {
    await go(p);
    await ev(`localStorage.setItem('bw:data-theme', '${theme}'); document.documentElement.setAttribute('data-theme', '${theme}')`);
    await sleep(150); await loadHelpers();
    const tag = `${p} [${theme}]`;
    const small = await j(`__bad(document.body, 4.5)`); const large = await j(`__bad(document.body, 3)`);
    const largeOnly = (large as any[]).filter(x => !(small as any[]).some(s => s.text === x.text && s.cls === x.cls));
    ok((small as any[]).length === 0, `${tag} text contrast >= 4.5 (${(small as any[]).length} bad${(small as any[]).length ? ": " + (small as any[]).map(x => `${x.tag}.${x.cls.split(" ")[0]} "${x.text}" ${x.ratio} ${x.color}`).join(" | ") : ""})`);
    ok((largeOnly as any[]).length === 0, `${tag} large text contrast >= 3`);
    const t = await j(`__targets()`); const tt = t as any[];
    // WCAG 2.2 AA target size (24px) is the hard floor; 44px is the checklist. Report both.
    ok(tt.every(x => x.w >= 24 && x.h >= 24), `${tag} every target >= 24px (${tt.filter(x => x.w < 24 || x.h < 24).length} bad${tt.filter(x => x.w < 24 || x.h < 24).length ? ": " + tt.filter(x => x.w < 24 || x.h < 24).map(x => `${x.tag}.${x.cls.split(" ")[0]} "${x.text}" ${x.w}x${x.h}`).join(" | ") : ""})`);
    if (tt.length) console.log(`     ${tag} targets under 44px (checklist, not a fail): ` + tt.map(x => `${x.tag}.${x.cls.split(" ")[0]} "${x.text}" ${x.w}x${x.h}`).join(" | "));
    const ov = await j(`[...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.right > document.documentElement.clientWidth + 1 && !e.closest('.diagram-wrap, pre, .code') && getComputedStyle(e).position !== 'absolute'; }).slice(0, 5).map(e => e.tagName.toLowerCase() + '.' + (e.className?.baseVal ?? e.className ?? '').toString().split(' ')[0] + ' r=' + Math.round(e.getBoundingClientRect().right))`);
    ok((await j(`document.documentElement.scrollWidth`)) <= (await j(`document.documentElement.clientWidth`)) && (ov as any[]).length === 0, `${tag} no horizontal overflow` + ((ov as any[]).length ? " " + (ov as any[]).join(", ") : ""));
    ok(await j(`__hasReducedMotion()`), `${tag} reduced-motion media rule present`);
  }
  // B. Semantics, once (theme-independent)
  for (const p of PAGES) {
    await go(p); await loadHelpers();
    ok(await ev("document.documentElement.lang.length > 0"), `${p} html[lang] (${await ev("document.documentElement.lang")})`);
    const h = await j(`[...document.querySelectorAll('h1,h2,h3,h4')].map(e => +e.tagName[1])`); const hs = h as number[];
    ok(hs.length > 0 && hs[0] === 1 && hs.every((l, i) => i === 0 || l <= hs[i - 1] + 1), `${p} heading order (${hs.join(">")})`);
    ok(await j(`[...document.images].filter(i => i.getAttribute('alt') === null).length`) === 0 && await j(`[...document.images].filter(i => i.alt && !i.alt.trim()).length`) === 0, `${p} every img has an alt`);
    ok(await j(`[...document.querySelectorAll('svg')].filter(s => !s.getAttribute('aria-hidden') && s.getAttribute('role') !== 'img' && !s.getAttribute('aria-label') && s.closest('button, a') === null).length`) === 0, `${p} decorative svgs hidden or labelled`);
    ok(await j(`[...document.querySelectorAll('a[target=_blank]')].length`) === 0 || await j(`[...document.querySelectorAll('a[target=_blank]')].every(a => /tab|window/i.test(a.textContent + a.getAttribute('aria-label')))`) , `${p} external links warn when new tab`);
    ok(await j(`[...document.querySelectorAll('details')].filter(d => !d.querySelector('summary')).length`) === 0, `${p} every details has a summary`);
    ok(await j(`(document.querySelector('main') ? 1 : 0) + (document.querySelector('header') ? 1 : 0) + (document.querySelector('footer') ? 1 : 0)`) === 3 && await j(`document.querySelectorAll('main').length`) === 1, `${p} one header, main, footer`);
    const dups = await j(`(()=>{ const a = [...document.querySelectorAll('[id]')].map(e => e.id); return a.filter((v, i) => a.indexOf(v) !== i) })()`); ok((dups as string[]).length === 0, `${p} no duplicate ids` + ((dups as string[]).length ? ": " + [...new Set(dups as string[])].join(", ") : ""));
  }
  // C. Keyboard: tab through the first 12 stops on / and confirm visible focus ring on each
  await go("/");
  await ev("document.activeElement?.blur()");
  const stops: string[] = []; let ringsOk = true;
  for (let i = 0; i < 12; i++) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }); await sleep(40);
    const s = await j(`(()=>{ const a = document.activeElement; if (!a || a === document.body) return { n: 'body' }; const cs = getComputedStyle(a); return { n: a.tagName.toLowerCase() + (a.className ? '.' + a.className.toString().split(' ')[0] : ''), outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, left: Math.round(a.getBoundingClientRect().left), inView: a.getBoundingClientRect().top >= 0 && a.getBoundingClientRect().bottom <= innerHeight }; })()`);
    stops.push(`${(s as any).n}${(s as any).outline ? "" : "(NO RING)"}`); if (!(s as any).outline) ringsOk = false;
  }
  ok(ringsOk, `/ first 12 tab stops have a focus ring: ${stops.join(" > ")}`);
  ok(stops[0] === "a.skip", `/ first tab stop is the skip link (${stops[0]})`);
  // D. Mobile: 390px wide, nav reachable, no overflow, hero readable, targets >= 24
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  for (const p of ["/", "/docs/"]) {
    await go(p); await loadHelpers();
    ok((await j(`document.documentElement.scrollWidth`)) <= 390, `${p} 390px no horizontal overflow (scrollWidth ${await j(`document.documentElement.scrollWidth`)})`);
    const nav = await j(`[...document.querySelectorAll('.nav a')].filter(a => a.getBoundingClientRect().width > 0).map(a => a.textContent.trim())`); console.log("     390px nav links visible:", (nav as string[]).join(", "));
    ok((nav as string[]).includes("Docs") && (nav as string[]).includes("Changelog"), `${p} 390px Docs and Changelog reachable from the header`);
    const t = (await j(`__targets()`)) as any[]; const tb = t.filter(x => x.w < 24 || x.h < 24); ok(tb.length === 0, `${p} 390px targets >= 24px (${tb.length} bad${tb.length ? ": " + tb.map(x => `${x.tag}.${x.cls.split(" ")[0]} "${x.text}" ${x.w}x${x.h}`).join(" | ") : ""})`);
  }
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await go("/");
  ok(await ev(`getComputedStyle(document.documentElement).scrollBehavior`) === "auto", "reduced motion: scroll-behavior auto");
  await send("Emulation.setEmulatedMedia", { features: [] });
  // E. Zoom 200% at 1280 = 640 css px: text readable, no clipped CTA
  await send("Emulation.setDeviceMetricsOverride", { width: 640, height: 640, deviceScaleFactor: 1, mobile: false });
  await go("/");
  ok((await j(`document.documentElement.scrollWidth`)) <= 640, `/ 640px (200% zoom) no horizontal overflow`);
  ok(await j(`(()=>{ const b = document.querySelector('.btn--primary'); const r = b.getBoundingClientRect(); return r.right <= 640 && r.height >= 24 })()`), `/ 640px primary CTA visible`);
} catch (e: any) { console.log("CRASH:", e?.stack ?? e); fail++; }
finally { try { ws.close(); } catch {} chrome.kill(); srv.stop(true); spawnSync("pkill", ["-f", `user-data-dir=${PROF}`]); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }
