// Plugins page e2e: toggle switch + variant select persist through /api/plugins. Usage: bun test/ui-plugins.ts <base>
const PORT = 9334, PROF = require("os").tmpdir() + "/bloodrouter-chrome-prof2";
Bun.spawnSync(["pkill", "-f", `remote-debugging-port=${PORT}`]); Bun.spawnSync(["rm", "-rf", PROF]);
const chrome = Bun.spawn(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${PORT}`, "--user-data-dir=" + PROF, "about:blank"], { stdout: "ignore", stderr: "ignore" });
process.on("exit", () => Bun.spawnSync(["pkill", "-f", `user-data-dir=${PROF}`]));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const base = process.argv[2] ?? "http://127.0.0.1:20995";
let ws: WebSocket, id = 0; const pending = new Map<number, (v: any) => void>(); const errors: string[] = [];
try {
  let targets: any;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(100); } }
  ws = new WebSocket(targets.find((t: any) => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.text + " " + (m.params.exceptionDetails.exception?.description ?? "")); };
  const send = (method: string, params: any = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaljs = async (expr: string) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.result.value;
  await send("Runtime.enable"); await send("Page.enable");
  await send("Page.navigate", { url: base + "/" });
  for (let i = 0; i < 50; i++) { if (await evaljs("document.querySelector('#loginbox h3')?.textContent")) break; await sleep(100); }
  await evaljs(`(async()=>{const i=document.querySelector('input[name=password]');i.value='${process.env.PW ?? "smoke-pass-1"}';document.querySelector('#loginbox form').requestSubmit();})()`);
  await sleep(800);
  await evaljs(`location.hash='#/plugins'`); await sleep(600);
  let pass = 0, fail = 0;
  const chk = (name: string, ok: boolean, got = "") => { console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : ": " + got.slice(0, 300))); ok ? pass++ : fail++; };
  chk("5 cards", (await evaljs("document.querySelectorAll('#main .cards .panel').length")) === 5, String(await evaljs("document.querySelector('#main').innerText")));
  chk("ponytail has 3 variants", (await evaljs("document.querySelectorAll('select[data-variant=ponytail] option').length")) === 3);
  chk("rtk has no variant select", (await evaljs("!!document.querySelector('select[data-variant=rtk]')")) === false);
  chk("repo links", (await evaljs("[...document.querySelectorAll('#main .cards a[target=_blank]')].map(a=>a.href).join(' ')")).includes("github.com/dietrichgebert/ponytail"));
  await evaljs(`document.querySelector('input[data-sw=plugins][data-id=ponytail]').click()`); await sleep(700);
  let r = await (await fetch(base + "/api/plugins", { headers: { cookie: "" } })).text();
  let st = JSON.parse(await evaljs(`fetch('/api/plugins').then(r=>r.text())`));
  chk("ponytail enabled via switch", st.items.find((p: any) => p.id === "ponytail").enabled === true, JSON.stringify(st.items[0]));
  await evaljs(`(async()=>{const s=document.querySelector('select[data-variant=ponytail]');s.value='ultra';s.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(700);
  st = JSON.parse(await evaljs(`fetch('/api/plugins').then(r=>r.text())`));
  chk("variant ultra via select", st.items.find((p: any) => p.id === "ponytail").variant === "ultra", JSON.stringify(st.items[0]));
  await evaljs(`location.hash='#/usage'`); await sleep(400); await evaljs(`location.hash='#/plugins'`); await sleep(600);
  chk("state survives re-render", (await evaljs("document.querySelector('input[data-sw=plugins][data-id=ponytail]').checked")) === true && (await evaljs("document.querySelector('select[data-variant=ponytail]').value")) === "ultra");
  await evaljs(`document.querySelector('input[data-sw=plugins][data-id=ponytail]').click()`); await sleep(700);
  st = JSON.parse(await evaljs(`fetch('/api/plugins').then(r=>r.text())`));
  chk("ponytail disabled via switch", st.items.find((p: any) => p.id === "ponytail").enabled === false);
  chk("no console errors", errors.length === 0, errors.join(" | "));
  console.log(`passed=${pass} failed=${fail}`);
  process.exit(fail ? 1 : 0);
} finally { try { ws.close(); } catch {} Bun.spawnSync(["pkill", "-f", `user-data-dir=${PROF}`]); }
