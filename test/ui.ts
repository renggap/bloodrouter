// Dashboard e2e over CDP (chrome headless + bun websocket). Usage: bun test/ui.ts  (expects server on :20130 set up by test/smoke.sh; PW= overrides password)
// Logs in through the real form, visits each page, reports console errors + visible text.
const PORT = 9333, PROF = require("os").tmpdir() + "/bloodrouter-chrome-prof";
// A chrome left over from an aborted run keeps the port and a logged-in profile; kill it or we attach to the old one.
Bun.spawnSync(["pkill", "-f", `remote-debugging-port=${PORT}`]); Bun.spawnSync(["rm", "-rf", PROF]);
const chrome = Bun.spawn(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${PORT}`,
  "--user-data-dir=" + PROF, "about:blank"], { stdout: "ignore", stderr: "ignore" });
process.on("exit", () => Bun.spawnSync(["pkill", "-f", `user-data-dir=${PROF}`]));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let ws: WebSocket, id = 0; const pending = new Map<number, (v: any) => void>(); const errors: string[] = [];
try {
  let targets: any;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(100); } }
  ws = new WebSocket(targets.find((t: any) => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.text + " " + (m.params.exceptionDetails.exception?.description ?? ""));
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error" && !m.params.entry.text.startsWith("Failed to load resource")) errors.push(m.params.entry.text); };
  const send = (method: string, params: any = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaljs = async (expr: string) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error("page eval threw: " + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) + " <= " + expr.slice(0, 80)); return r.result?.result?.value; };
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  await send("Page.navigate", { url: (process.argv[2] ?? "http://127.0.0.1:20130") + "/" });
  const base = process.argv[2] ?? "http://127.0.0.1:20130";
  let formTitle: any; for (let i = 0; i < 50; i++) { formTitle = await evaljs("document.querySelector('#loginbox h3')?.textContent"); if (formTitle) break; await sleep(100); }
  console.log("login form:", formTitle);
  await evaljs(`(async()=>{const i=document.querySelector('input[name=password]');i.value='${process.env.PW ?? "smoke-pass-1"}';document.querySelector('#loginbox form').requestSubmit();})()`); await sleep(800);
  const logoutVisible = await evaljs("!document.querySelector('#logout').hidden");
  console.log("logged in:", logoutVisible);
  let pass = 0, fail = 0;
  const chk = (name: string, ok: boolean, got = "") => { console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : ": " + got.slice(0, 300))); ok ? pass++ : fail++; };
  for (const page of ["home", "providers", "keys", "combos", "plugins", "usage"]) {
    await evaljs(`location.hash='#/${page}'`); await sleep(600);
    const text = await evaljs("document.querySelector('#main').innerText");
    const rows = await evaljs("document.querySelectorAll('#main table tr').length");
    console.log(`--- ${page}: ${rows} table rows`);
    if (page === "usage") console.log(text.split("\n").slice(0, 8).join(" | "));
    const h2 = await evaljs("document.querySelector('#main h2')?.textContent");
    chk(`${page} renders`, (text as string).length > 20 && (h2 as string | undefined)?.startsWith(page === "keys" ? "API keys" : page[0].toUpperCase() + page.slice(1)), `${h2} :: ${text}`);
  }
  // home: base url shown, first api key inlined in examples, default route is home, theme btn adjacent to logout
  await evaljs(`location.hash='#/home'`); await sleep(600);
  const homeHtml = await evaljs("document.querySelector('#main').innerHTML");
  chk("home shows base url", (homeHtml as string).includes(base), homeHtml);
  chk("home inlines a key", /br-[A-Za-z0-9]{6,}/.test(homeHtml as string), homeHtml);
  chk("home has curl + both SDKs", ["curl ", "OpenAI(base_url", "anthropic.Anthropic(base_url"].every(s => (homeHtml as string).includes(s)));
  const gap = await evaljs("document.querySelector('#logout').getBoundingClientRect().left - document.querySelector('#theme').getBoundingClientRect().right");
  chk("theme btn next to logout", gap <= 20 && gap >= 0, `gap=${gap}`);
  await evaljs("document.querySelector('#logout').click()"); await sleep(600);
  await evaljs("location.hash=''");
  await evaljs(`(async()=>{const i=document.querySelector('input[name=password]');i.value='${process.env.PW ?? "smoke-pass-1"}';document.querySelector('#loginbox form').requestSubmit();})()`); await sleep(800);
  const defaultText = await evaljs("document.querySelector('#main').innerText");
  chk("default route is home", (defaultText as string).startsWith("Home") && (defaultText as string).includes(base), defaultText);
  await evaljs(`location.hash='#/providers'`); await sleep(500);
  // add-provider form hidden by default; toggle button shows it; edit also reveals it
  const tgState = async () => await evaljs("[document.getElementById('pform-wrap').hidden, document.querySelector('[data-toggle=provider]').getAttribute('aria-expanded')].join('/')");
  chk("provider form hidden by default", (await tgState()) === "true/false", await tgState());
  await evaljs("document.querySelector('[data-toggle=provider]').click()"); await sleep(200);
  chk("toggle shows form", (await tgState()) === "false/true", await tgState());
  await evaljs("document.querySelector('[data-toggle=provider]').click()"); await sleep(200);
  chk("toggle hides form again", (await tgState()) === "true/false", await tgState());
  // footer credits
  const foot = await evaljs("document.querySelector('footer').innerText");
  chk("footer credits Blood + JokoUI", /Blood/.test(foot as string) && /JokoUI/.test(foot as string), foot);
  chk("footer links", await evaljs("[...document.querySelectorAll('footer a')].map(a=>a.href).join(' ')==='https://github.com/anomalyco/blood https://github.com/rayasabari/joko-ui'"), await evaljs("[...document.querySelectorAll('footer a')].map(a=>a.href).join(' ')"));
  // provider form UX: fieldsets, password toggle, dialect radio drives auth header + hint
  const formHtml = await evaljs("document.querySelector('form[data-on=provider]').outerHTML");
  chk("provider form has 3 fieldsets", ((formHtml as string).match(/<fieldset>/g) || []).length === 3, formHtml);
  chk("api key input is password type", /name="api_key" type="password"/.test(formHtml as string), formHtml);
  await evaljs("document.querySelector('[data-pw]').click()");
  chk("show toggles to text", await evaljs("document.querySelector('[name=api_key]').type==='text' && document.querySelector('[data-pw]').textContent==='Hide'"));
  await evaljs("document.querySelector('[data-pw]').click()");
  chk("hide toggles back", await evaljs("document.querySelector('[name=api_key]').type==='password'"));
  await evaljs("document.querySelector('input[name=dialect][value=anthropic]').click()");
  chk("anthropic dialect -> x-api-key", await evaljs("document.querySelector('[name=auth_header]').value==='x-api-key'"), await evaljs("document.querySelector('[name=auth_header]').value"));
  chk("dialect hint mentions /v1/messages", await evaljs("document.querySelector('#dialect-h').textContent.includes('/v1/messages')"));
  await evaljs("document.querySelector('input[name=dialect][value=openai]').click()");
  chk("openai dialect -> bearer", await evaljs("document.querySelector('[name=auth_header]').value==='bearer'"));
  // create a provider through the form, then delete it through the UI (confirm dialog auto-accepted)
  const before = await evaljs("document.querySelectorAll('#main table tr').length");
  await evaljs(`(async()=>{const set=(n,v)=>{const e=document.querySelector('form[data-on=provider] [name='+n+']');e.value=v};set('name','UIProv');set('base_url','http://127.0.0.1:9091');set('api_key','sk-ui');set('models','mock-1, mock-9');document.querySelector('form[data-on=provider]').requestSubmit();})()`);
  await sleep(700);
  const toast = await evaljs("document.querySelector('#msg').textContent");
  chk("provider created via form", toast === "provider UIProv saved", toast);
  const after = await evaljs("document.querySelectorAll('#main table tr').length");
  chk("provider row added", after === before + 1, `${before} -> ${after}`);
  const rowText = await evaljs("document.querySelector('#main table').innerText");
  chk("row shows models", (rowText as string).includes("mock-1, mock-9"), rowText);
  // edit mode fills the radio + keeps key blank + shows Cancel
  await evaljs(`(async()=>{const b=[...document.querySelectorAll('[data-edit=providers]')].find(b=>b.closest('tr').innerText.includes('UIProv'));b.click();})()`); await sleep(300);
  chk("edit fills dialect radio", await evaljs("document.querySelector('input[name=dialect]:checked')?.value==='openai'"));
  chk("edit leaves key blank", await evaljs("document.querySelector('[name=api_key]').value===''"));
  chk("edit shows heading + cancel", await evaljs("document.querySelector('#pform-h').textContent==='Edit provider' && !document.querySelector('[data-cancel]').hidden"));
  chk("edit reveals form", await evaljs("!document.getElementById('pform-wrap').hidden"));
  await evaljs("document.querySelector('[data-cancel]').click()"); await sleep(500);
  await evaljs("window.confirm=()=>true");
  await evaljs(`(async()=>{const b=[...document.querySelectorAll('[data-del=providers]')].find(b=>b.closest('tr').innerText.includes('UIProv'));b.click();})()`); await sleep(700);
  const toast2 = await evaljs("document.querySelector('#msg').textContent");
  const after2 = await evaljs("document.querySelectorAll('#main table tr').length");
  chk("provider deleted via UI", toast2 === "provider deleted" && after2 === before, `${toast2} rows=${after2}`);
  // usage: month + day tables, stat cards, pager, hash routing #/usage/N
  await evaljs(`location.hash='#/usage'`); await sleep(600);
  const usageH2 = await evaljs("[...document.querySelectorAll('#main h2')].map(h=>h.textContent).join('|')");
  chk("usage has chart + recent tables", usageH2 === "Usage|Recent requests", usageH2);
  const usageText = await evaljs("document.querySelector('#main').innerText");
  chk("usage shows this month row", (usageText as string).includes(new Date().toISOString().slice(0, 7)), usageText);
  const total = +((await evaljs("fetch('/api/usage').then(r=>r.json()).then(u=>u.total)")) as number);  // from API: pager text only exists when total>25
  const pages = Math.max(1, Math.ceil(total / 25));
  const recentRows = (await evaljs("document.querySelectorAll('#main table:last-of-type tr').length")) as number - 1;
  chk("recent rows = min(total,25)", recentRows === Math.min(total, 25), `rows=${recentRows} total=${total}`);
  if (total > 25) {
    chk("pager text", await evaljs(`document.querySelector('.pager').innerText.replace(/\\s+/g,' ')==='Prev Page 1 / ${pages} (${total} kept, last 1000) Next'`), await evaljs("document.querySelector('.pager')?.innerText"));
    chk("prev disabled on page 1", await evaljs("document.querySelector('[data-pg=\"0\"]').disabled"));
    const p1 = await evaljs("fetch('/api/usage?page=1').then(r=>r.json()).then(u=>u.recent[0].id)");
    await evaljs("document.querySelector('[data-pg=\"2\"]').click()"); await sleep(600);
    chk("next -> #/usage/2, prev enabled, page 2 text", await evaljs(`location.hash==='#/usage/2' && !document.querySelector('[data-pg=\"1\"]').disabled && document.querySelector('.pager').innerText.includes('Page 2 / ${pages}')`));
    const p2 = await evaljs("fetch('/api/usage?page=2').then(r=>r.json()).then(u=>u.recent[0].id)");
    chk("page 2 serves different rows (api)", p1 !== p2, `p1=${p1} p2=${p2}`);
    chk("page 2 renders remaining rows", (await evaljs("document.querySelectorAll('#main table:last-of-type tr').length")) === Math.min(25, total - 25) + 1);
    await evaljs("location.hash='#/usage/1'"); await sleep(400);
  } else {
    chk("no pager when <=25", await evaljs("document.querySelector('.pager')===null"));
  }
  chk("no console errors", errors.length === 0, errors.join(" | "));
  console.log(`passed=${pass} failed=${fail}`);
  process.exit(fail ? 1 : 0);
} finally { ws?.close(); }
