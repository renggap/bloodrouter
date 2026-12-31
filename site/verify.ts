// Headless-browser checks on the built site: every internal link resolves, theme toggle works, tabs switch,
// copy button reports Copied, JSON-LD parses, no console errors. Usage: bun site/verify.ts <dist-dir> [base]
import { spawnSync } from "child_process";
const dist = process.argv[2] ?? "target/site-dist";
const PORT = 9339, PROF = `${require("os").tmpdir()}/bloodrouter-site-verify-prof`;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
spawnSync("rm", ["-rf", PROF]);
const types: Record<string, string> = { html: "text/html; charset=utf-8", css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png", txt: "text/plain; charset=utf-8", xml: "application/xml", webmanifest: "application/manifest+json" };
const srv = Bun.serve({ port: PORT, hostname: "127.0.0.1", fetch: async req => {
  let p = new URL(req.url).pathname, f = dist + p; if (p.endsWith("/")) f += "index.html";
  let b = await Bun.file(f).arrayBuffer().catch(() => null);
  if (!b && !p.endsWith("/")) { b = await Bun.file(f + "/index.html").arrayBuffer().catch(() => null); if (b) return Response.redirect(req.url + "/", 301); }
  if (!b) return new Response(await Bun.file(dist + "/404.html").arrayBuffer(), { status: 404, headers: { "content-type": types.html } });
  return new Response(b, { headers: { "content-type": types[f.split(".").pop() ?? ""] ?? "application/octet-stream" } });
}});
const base = `http://127.0.0.1:${PORT}`;
const chrome = Bun.spawn(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=9340`, "--window-size=1280,900", "--user-data-dir=" + PROF, "about:blank"], { stdout: "ignore", stderr: "ignore" });
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? "ok   " : "FAIL ") + m); c ? pass++ : fail++; };
try {
  let targets: any;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch("http://127.0.0.1:9340/json")).json(); break; } catch { await sleep(100); } }
  const ws = new WebSocket(targets.find((t: any) => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map<number, (v: any) => void>(); const consoleErrors: string[] = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") consoleErrors.push(m.params.args.map((a: any) => a.value ?? a.description).join(" ")); if (m.method === "Runtime.exceptionThrown") consoleErrors.push(m.params.exceptionDetails.text); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } };
  const send = (method: string, params: any = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr: string) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text + " " + (r.result.exceptionDetails.exception?.description ?? "")); return r.result.result.value; };
  const go = async (path: string) => { await send("Page.navigate", { url: base + path }); for (let i = 0; i < 50; i++) { if (await ev("document.readyState==='complete'?1:0")) break; await sleep(100); } await sleep(100); };
  await send("Page.enable"); await send("Runtime.enable");
  await send("Browser.grantPermissions", { origin: base, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  // 1. every page: internal links + img/src resolve (HTTP), exactly one h1, title set
  for (const p of ["/", "/docs/", "/changelog/", "/404.html"]) {
    await go(p);
    const urls = JSON.parse(await ev(`JSON.stringify([...new Set([...document.querySelectorAll('a[href^="/"],img[src^="/"],link[href^="/"],script[src^="/"]')].map(e=>e.getAttribute('href')||e.getAttribute('src')))])`)) as string[];
    const bad: string[] = [];
    for (const u of urls) { const r = await fetch(base + u, { redirect: "manual" }); if (!(r.status === 200 || (u.startsWith("/#") ))) bad.push(`${u}=${r.status}`); }
    ok(bad.length === 0, `${p} ${urls.length} internal refs resolve${bad.length ? " (bad: " + bad.join(",") + ")" : ""}`);
    ok((await ev("document.querySelectorAll('h1').length")) === 1, `${p} exactly one h1`);
    ok((await ev("document.title")).length > 10, `${p} title`);
    ok((await ev("!!document.querySelector('link[rel=canonical][href^=\"https://bloodrouter.pages.dev\"]')")), `${p} absolute canonical`);
    ok((await ev("!!document.querySelector('meta[property=\"og:image\"]')")), `${p} og:image`);
    const ld = await ev("(()=>{try{return JSON.parse(document.querySelector('script[type=\"application/ld+json\"]').textContent)['@type']}catch(e){return null}})()");
    ok(ld === "SoftwareApplication", `${p} JSON-LD parses with @type`);
  }
  // 2. 404 is noindex, not in sitemap; sitemap lists the three pages
  await go("/404.html");
  ok(await ev("!!document.querySelector('meta[name=robots][content=noindex]')"), "404 noindex");
  const sm = await (await fetch(base + "/sitemap.xml")).text();
  ok(!sm.includes("404") && sm.includes("/docs/") && sm.includes("/changelog/") && sm.includes("pages.dev/</loc>"), "sitemap: 3 pages, no 404");
  // 3. theme toggle: DocAttr tap + remember
  await go("/");
  ok((await ev("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()")) !== "", "css vars present");
  await ev("document.querySelector('[data-theme-btn=light]').click()"); await sleep(150);
  ok((await ev("document.documentElement.getAttribute('data-theme')")) === "light", "theme toggle sets data-theme=light");
  ok((await ev("localStorage.getItem('bw:data-theme')")) === "light", "theme remembered in localStorage");
  await go("/docs/");
  ok((await ev("document.documentElement.getAttribute('data-theme')")) === "light", "theme restored before paint on next page");
  await ev("document.querySelector('[data-theme-btn=dark]').click()"); await sleep(150);
  ok((await ev("document.documentElement.getAttribute('data-theme')")) === "dark", "theme toggle back to dark");
  // 4. tabs (install group)
  await go("/");
  await ev("document.querySelector('[data-bw-group=install][data-bw-panel=manual]').click()"); await sleep(150);
  ok(await ev("document.querySelector('[data-bw-panel-group=install][data-bw-panel-id=manual]').hidden===false && document.querySelector('[data-bw-panel-group=install][data-bw-panel-id=systemd]').hidden===true"), "install tab switches panel");
  ok(await ev("document.querySelector('[data-bw-group=install][data-bw-panel=manual]').getAttribute('aria-selected')==='true'"), "tab aria-selected moves");
  await ev("document.querySelector('[data-bw-group=client][data-bw-panel=anthropic]').click()"); await sleep(150);
  ok(await ev("document.querySelector('[data-bw-panel-group=client][data-bw-panel-id=anthropic]').textContent.includes('anthropic.Anthropic')"), "client tab shows Anthropic snippet");
  // 5. copy button: tap `done` text is wired (clipboard write itself is not observable headless, see tap runtime)
  ok(await ev("document.querySelector('.code__copy').dataset.bwDone") === "Copied" && await ev("document.querySelector('.code__copy').dataset.bwCopy.length") > 10, "copy button has bwDone=Copied and bwCopy payload");
  // 6. details/summary toggle, toc anchors exist
  await go("/");
  await ev("document.querySelector('details[name=faq] summary').click()"); await sleep(100);
  ok(await ev("document.querySelector('details[name=faq]').open"), "faq details opens");
  await go("/docs/");
  const ids = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.toc a')].map(a=>a.getAttribute('href').slice(1)))`)) as string[];
  const missing = JSON.parse(await ev(`JSON.stringify(${JSON.stringify(ids)}.filter(i=>!document.getElementById(i)))`)) as string[];
  ok(missing.length === 0, "docs: every toc target id exists (" + ids.length + ")" + (missing.length ? " missing: " + missing.join(",") : ""));
  ok(consoleErrors.length === 0, "no console errors" + (consoleErrors.length ? ": " + consoleErrors.join(" | ").slice(0, 200) : ""));
  // 7. llms.txt and manifest
  const ll = await (await fetch(base + "/llms.txt")).text();
  ok(ll.startsWith("# bloodrouter") && ll.includes("/v1/chat/completions") && (await fetch(base + "/llms.txt")).headers.get("content-type")?.includes("text/plain"), "llms.txt served as text/plain");
  const mf = await (await fetch(base + "/site.webmanifest")).json();
  ok(mf.name === "bloodrouter" && mf.icons[0].src === "/favicon.svg", "webmanifest parses");
} catch (e: any) { console.log("CRASH:", e?.stack ?? e); fail++; }
finally { try { ws.close(); } catch {} chrome.kill(); srv.stop(true); spawnSync("pkill", ["-f", `user-data-dir=${PROF}`]); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }
