// Screenshots of dashboard pages against the ISOLATED instance (:20994). Usage: bun test/shots.ts [base] [pw]
const base = process.argv[2] ?? "http://127.0.0.1:20994", PW = process.argv[3] ?? "e2e-pass-6";
const PORT = 9337, PROF = require("os").tmpdir() + "/bloodrouter-chrome-prof-shots", SHOTS = process.env.SHOTS ?? require("os").tmpdir();
Bun.spawnSync(["pkill", "-f", `remote-debugging-port=${PORT}`]); Bun.spawnSync(["rm", "-rf", PROF]);
const chrome = Bun.spawn(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${PORT}`, "--window-size=1200,900",
  "--user-data-dir=" + PROF, "about:blank"], { stdout: "ignore", stderr: "ignore" });
process.on("exit", () => Bun.spawnSync(["pkill", "-f", `user-data-dir=${PROF}`]));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let ws: WebSocket, id = 0; const pending = new Map<number, (v: any) => void>();
try {
  let targets: any;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(100); } }
  ws = new WebSocket(targets.find((t: any) => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } };
  const send = (method: string, params: any = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaljs = async (expr: string) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text + " " + (r.result.exceptionDetails.exception?.description ?? "")); return r.result.result.value; };
  const shot = async (name: string, sel?: string) => {
    const clip = sel ? await send("Page.getLayoutMetrics").then(async () => evaljs(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return JSON.stringify({x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height})})()`)) : null;
    const r = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...JSON.parse(clip), scale: 1 } } : {}) });
    await Bun.write(`${SHOTS}/shot-${name}.png`, Buffer.from(r.result.data, "base64")); console.log("shot", name);
  };
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: base + "/" });
  for (let i = 0; i < 50; i++) { if (await evaljs("document.querySelector('#loginbox h3')?.textContent")) break; await sleep(100); }
  await evaljs(`(async()=>{const i=document.querySelector('input[name=password]');i.value=${JSON.stringify(PW)};document.querySelector('#loginbox form').requestSubmit();})()`); await sleep(900);
  await evaljs(`location.hash='#/usage'`); await sleep(600);
  await shot("usage");
  await evaljs(`document.documentElement.classList.remove('light');document.documentElement.classList.add('dark')`); await sleep(200);
  await shot("usage-dark");
  await evaljs(`document.documentElement.classList.remove('dark');document.documentElement.classList.add('light')`); await sleep(100);
  await evaljs(`location.hash='#/combos'`); await sleep(500); await shot("combos-closed");
  await evaljs(`document.querySelector('[data-toggle=combo]').click()`); await sleep(400); await shot("combos-open");
  await evaljs(`location.hash='#/providers'`); await sleep(500);
  await evaljs(`document.querySelector('[data-edit=providers]')?.click()`); await sleep(600);
  if (!(await evaljs("!!document.querySelector('[data-ptest]')"))) { await evaljs(`document.querySelector('[data-toggle=provider]').click()`); await sleep(400); }
  await evaljs(`document.querySelector('[data-ptest]').click()`); await sleep(2500);
  await shot("provider-edit", "form[data-on=provider]");
  const geo = JSON.parse(await evaljs(`(()=>{const a=document.querySelector('form[data-on=provider] .acts'),b=[...a.children].map(c=>{const r=c.getBoundingClientRect();return {t:c.tagName+'.'+c.className+(c.id?'#'+c.id:''),x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height),txt:(c.textContent||'').slice(0,40)}});const r=a.getBoundingClientRect();return JSON.stringify({acts:{w:Math.round(r.width),h:Math.round(r.height)},children:b,msg:document.querySelector('#ptest-msg').textContent})})()`));
  console.log("acts geometry:", JSON.stringify(geo));
} catch (e: any) { console.log("CRASH:", e?.stack ?? e); }
finally { try { ws?.close(); } catch {} Bun.spawnSync(["pkill", "-f", `user-data-dir=${PROF}`]); process.exit(0); }
