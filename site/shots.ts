// Dashboard screenshots for the marketing site. Isolated instance on :20995 (mock upstream, scratch db),
// never data/ or the systemd service. Usage: bun site/shots.ts   -> site/public/shot-*.png
const OUT = process.env.SITE_OUT ?? `${require("os").tmpdir()}/bloodrouter-site-shots`;
const DB = `${OUT}/bloodrouter.db`, BASE = "http://127.0.0.1:20995", PW = "smoke-pass-1";
const PORT = 9338, PROF = `${OUT}/chrome-prof`;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let stage = "start";
const die = (code = 0) => { for (const p of procs) try { p.kill(); } catch {} Bun.spawnSync(["pkill", "-f", `user-data-dir=${PROF}`]); process.exit(code); };
setTimeout(() => { console.log("TIMEOUT at stage:", stage); die(1); }, 80000);
Bun.spawnSync(["mkdir", "-p", OUT]);
Bun.spawnSync(["pkill", "-f", "test/mock-upstream.js"]);
Bun.spawnSync(["rm", "-rf", PROF]); Bun.spawnSync(["rm", "-f", DB, DB + "-wal", DB + "-shm"]);
const procs: any[] = [];
process.on("exit", () => die()); process.on("SIGINT", () => die());
procs.push(Bun.spawn(["bun", "test/mock-upstream.js"], { stdout: "ignore", stderr: "ignore" }));
procs.push(Bun.spawn(["./target/bloodrouter"], { env: { ...process.env, PORT: "20995", BLOODROUTER_DB: DB }, stdout: "ignore", stderr: "ignore" }));
procs.push(Bun.spawn(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${PORT}`, "--window-size=1200,900",
  "--user-data-dir=" + PROF, "about:blank"], { stdout: "ignore", stderr: "ignore" }));
try {
  stage = "wait instance";
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/api/ready")).status === 200) break; } catch {} await sleep(100); }
  await fetch(BASE + "/api/setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PW }) });
  Bun.spawnSync(["bun", "test/seed.ts", DB]);
  for (let i = 0; i < 14; i++) {
    await fetch(BASE + "/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer br-test123" },
      body: JSON.stringify({ model: i % 3 === 0 ? "mock-slow" : "mock-1", messages: [{ role: "user", content: "hi " + i }] }) }).catch(() => {});
    await fetch(BASE + "/v1/messages", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer br-test123" },
      body: JSON.stringify({ model: "mock-claude", max_tokens: 32, messages: [{ role: "user", content: "hey " + i }] }) }).catch(() => {});
  }
  console.log("instance up, seeded, traffic sent");
  // Spread the usage rows over the past two weeks so the per-day charts read like a real install.
  Bun.spawnSync(["bun", "-e", `const {Database}=require("bun:sqlite");const d=new Database(process.argv[1]);const rows=d.query("SELECT id FROM usage_history").all();const now=Math.floor(Date.now()/1000);let i=0;for(const r of rows){const day=(i*7)%14;const t=now-day*86400-((i*937)%40000);d.query("UPDATE usage_history SET timestamp=? WHERE id=?").run(t,r.id);i++}console.log("backdated",rows.length,"rows")`, DB]);
  stage = "chrome cdp";
  let targets: any;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(100); } }
  const ws = new WebSocket(targets.find((t: any) => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map<number, (v: any) => void>();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } };
  const send = (method: string, params: any = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaljs = async (expr: string) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text); return r.result.result.value; };
  const shot = async (name: string, height = 900) => { const r = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 1200, height, scale: 1 } }); await Bun.write(`site/public/shot-${name}.png`, Buffer.from(r.result.data, "base64")); console.log("wrote site/public/shot-" + name + ".png"); };
  const theme = async (t: string) => { await evaljs(`document.documentElement.classList.remove('dark','light');document.documentElement.classList.add('${t}');localStorage.theme='${t}'`); await sleep(150); };
  console.log("cdp connected");
  stage = "login";
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: BASE + "/" });
  for (let i = 0; i < 50; i++) { if (await evaljs("document.querySelector('#loginbox input[name=password]')?1:0")) break; await sleep(100); }
  await evaljs(`(async()=>{const i=document.querySelector('input[name=password]');i.value=${JSON.stringify(PW)};document.querySelector('#loginbox form').requestSubmit();})()`);
  await sleep(900);
  console.log("logged in");
  stage = "shots";
  await evaljs(`location.hash='#/providers'`); await theme("dark"); await sleep(500);
  await shot("providers-dark", 520);
  await evaljs(`location.hash='#/usage'`); await theme("light"); await sleep(700);
  await shot("usage-light");
  await evaljs(`location.hash='#/providers'`); await theme("light"); await sleep(500);
  await shot("providers-light", 520);
  await evaljs(`location.hash='#/usage'`); await theme("dark"); await sleep(700);
  await shot("usage-dark");
  die(0);
} catch (e: any) { console.log("CRASH at", stage, ":", e?.stack ?? e); die(1); }
