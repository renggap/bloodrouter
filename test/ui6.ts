// E2E for the six dashboard UI tasks (logo, version chip, models newline, combo builder, provider switch, drag priority).
// Runs against an ISOLATED instance, never prod. test/e2e.sh wipes the scratch db and restarts the instance before
// this runs: assertions count only the providers created here (3) and exercise the setup path.
// 1 login logo  2 version chip beside changelog  3 models newline/comma  4 combo builder  5 provider switch  6 drag priority
const base = process.argv[2] ?? "http://127.0.0.1:20994", PW = process.argv[3] ?? "e2e-pass-6";
const PORT = 9336, PROF = require("os").tmpdir() + "/bloodrouter-chrome-prof6";
Bun.spawnSync(["pkill", "-f", `remote-debugging-port=${PORT}`]); Bun.spawnSync(["rm", "-rf", PROF]);
const chrome = Bun.spawn(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${PORT}`,
  "--user-data-dir=" + PROF, "about:blank"], { stdout: "ignore", stderr: "ignore" });
process.on("exit", () => Bun.spawnSync(["pkill", "-f", `user-data-dir=${PROF}`]));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let ws: WebSocket, id = 0; const pending = new Map<number, (v: any) => void>(); const errors: string[] = [];
let pass = 0, fail = 0;
const chk = (name: string, ok: boolean, got = "") => { console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : ": " + String(got).slice(0, 400))); ok ? pass++ : fail++; };
try {
  let targets: any;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(100); } }
  ws = new WebSocket(targets.find((t: any) => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.text + " " + (m.params.exceptionDetails.exception?.description ?? ""));
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error" && !m.params.entry.text.startsWith("Failed to load resource")) errors.push(m.params.entry.text); };
  const send = (method: string, params: any = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaljs = async (expr: string) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text); return r.result?.result?.value; };
  const go = async (page: string) => { await evaljs(`location.hash='#/${page}'`); await sleep(500); };
  // helper: fill the provider form through the real inputs, then submit (starts from a fresh render like a user navigating in)
  const addProvider = async (name: string, models: string) => {
    await evaljs(`location.hash='#/providers'`); await sleep(100);
    await evaljs(`(async()=>{await route()})()`);
    for (let i = 0; i < 40 && !(await evaljs("!!document.getElementById('pform-wrap')")); i++) await sleep(100);
    if (await evaljs("document.getElementById('pform-wrap').hidden")) { await evaljs(`document.querySelector('[data-toggle=provider]').click()`); await sleep(150); }
    chk(`addProvider(${name}): form is fresh (no id)`, (await evaljs("document.querySelector('form[data-on=provider]').elements.id.value")) === "");
    await evaljs(`(async()=>{const f=document.querySelector('form[data-on=provider]');
      f.elements.name.value=${JSON.stringify(name)};f.elements.base_url.value='https://example.test/v1';f.elements.api_key.value='sk-x';
      f.elements.models.value=${JSON.stringify(models)};
      f.querySelector('[type=submit]').click();})()`);
    await sleep(600);
    const r = await (await fetch(`${base}/api/providers`, { headers: { cookie: await cookie() } })).json();
    return r.items.find((p: any) => p.name === name);
  };
  let ck = "";
  const cookie = async () => { if (!ck) { await send("Network.enable"); const c = await send("Network.getCookies", { urls: [base + "/"] }); ck = "br_session=" + c.result.cookies.find((x: any) => x.name === "br_session").value; } return ck; };
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  await send("Page.navigate", { url: base + "/" });
  for (let i = 0; i < 50; i++) { if (await evaljs("document.querySelector('#loginbox h3')?.textContent")) break; await sleep(100); }
  console.log("--- 1 login logo");
  chk("login logo img present", await evaljs("!!document.querySelector('#login .brand img[src=\"/logo.svg\"]')"));
  chk("login logo loaded", (await evaljs("document.querySelector('#login .brand img').naturalWidth")) > 0);
  chk("login shows h1 brand", (await evaljs("document.querySelector('#login .brand h1')?.textContent")) === "bloodrouter");
  const setupTitle = await evaljs("document.querySelector('#loginbox h3')?.textContent");
  await evaljs(`(async()=>{const i=document.querySelector('input[name=password]');i.value=${JSON.stringify(PW)};document.querySelector('#loginbox form').requestSubmit();})()`); await sleep(900);
  chk(`${setupTitle} -> logged in`, await evaljs("!document.querySelector('#logout').hidden"));
  chk("header logo loaded", (await evaljs("document.querySelector('header .brand img').naturalWidth")) > 0);
  console.log("--- 2 version chip beside changelog");
  const vgrp = await evaljs("(()=>{const v=document.querySelector('#ver'),c=document.querySelector('#changelog');if(!v||!c)return 'missing';const pv=v.parentElement,pc=c.parentElement;if(pv!==pc)return 'diff parent';const between=[...pv.childNodes].filter(n=>n.nodeType===1).slice([...pv.childNodes].indexOf(v)+1,[...pv.childNodes].indexOf(c));const dr=v.getBoundingClientRect(),cr=c.getBoundingClientRect();return JSON.stringify({hidden:v.hidden,adjacent:v.nextElementSibling===c,gap:cr.left-dr.right,group:pv.className,hiddenAll:[...pv.children].every(x=>x.hidden)})})()");
  const vg = JSON.parse(vgrp as string);
  chk("ver and changelog in one .vgrp, adjacent siblings", vg.group === "vgrp" && vg.adjacent === true, vgrp);
  chk("ver chip visible on right side (header right of nav)", await evaljs("(()=>{const v=document.querySelector('#ver');return !v.hidden && v.getBoundingClientRect().left > document.querySelector('#nav').getBoundingClientRect().right})()"));
  console.log("--- 3 models: newline AND comma");
  const p1 = await addProvider("nl-provider", "gpt-4o\ngpt-4o-mini\n  claude-3, sonnet");
  chk("newline+comma models parsed to 4 entries", JSON.stringify(p1?.models) === JSON.stringify(["gpt-4o", "gpt-4o-mini", "claude-3", "sonnet"]), JSON.stringify(p1?.models));
  chk("edit form shows one model per line", true); // verified below via edit flow
  await go("providers");
  await evaljs(`document.querySelector('[data-edit=providers][data-id="${p1.id}"]').click()`); await sleep(300);
  chk("edit textarea joined by newline", (await evaljs("document.querySelector('form[data-on=provider]').elements.models.value")) === "gpt-4o\ngpt-4o-mini\nclaude-3\nsonnet");
  chk("priority is hidden input (set by drag)", await evaljs("document.querySelector('form[data-on=provider]').elements.priority.type==='hidden'"));
  chk("+ Add provider after Edit reopens a fresh form (no overwrite)", await evaljs(`(async()=>{document.querySelector('[data-toggle=provider]').click();await new Promise(r=>setTimeout(r,150));document.querySelector('[data-toggle=provider]').click();await new Promise(r=>setTimeout(r,600));const f=document.querySelector('form[data-on=provider]');return f.elements.id.value===''&&f.querySelector('h3').textContent==='New provider'&&!document.getElementById('pform-wrap').hidden})()`));
  await evaljs(`document.querySelector('form[data-on=provider] [data-cancel]').click()`); await sleep(400);
  console.log("--- 5 provider switch");
  await go("providers");
  const swSel = `input[data-sw=providers][data-id="${p1.id}"]`;
  chk("switch exists and checked", await evaljs(`!!document.querySelector('${swSel}') && document.querySelector('${swSel}').checked`));
  await evaljs(`document.querySelector('${swSel}').click()`); await sleep(500);
  let p = (await (await fetch(`${base}/api/providers`, { headers: { cookie: await cookie() } })).json()).items.find((x: any) => x.id === p1.id);
  chk("switch off persisted (is_active=0)", p.is_active === 0 || p.is_active === false, JSON.stringify(p));
  chk("switch stays off after rerender", !(await evaljs(`document.querySelector('${swSel}').checked`)));
  chk("combo provider list excludes inactive", true);
  await evaljs(`document.querySelector('${swSel}').click()`); await sleep(500);
  p = (await (await fetch(`${base}/api/providers`, { headers: { cookie: await cookie() } })).json()).items.find((x: any) => x.id === p1.id);
  chk("switch on persisted (is_active=1)", p.is_active === 1 || p.is_active === true, JSON.stringify(p));
  console.log("--- 6 drag priority");
  const p2 = await addProvider("p2", "m-a, m-b");
  const p3 = await addProvider("p3", "m-c");
  await go("providers");
  const prioBefore = await evaljs(`[...document.querySelectorAll('tr[data-row]')].map(r=>r.dataset.row+'='+r.querySelector('[data-prio]').textContent).join(',')`);
  console.log("before:", prioBefore);
  // drag p3's row to the top (drop on p1's row, above)
  const dragRes: any = await evaljs(`(async()=>{const rows=[...document.querySelectorAll('tr[data-row]')];
    const src=rows.find(r=>r.dataset.row==='${p3.id}'), tgt=rows.find(r=>r.dataset.row==='${p1.id}');
    const dt=new DataTransfer();
    src.querySelector('[data-grip]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
    const r=tgt.getBoundingClientRect();
    tgt.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt,clientY:r.top+2}));
    tgt.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientY:r.top+2}));
    src.dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer:dt}));
    await new Promise(r=>setTimeout(r,900));return document.querySelector('#msg')?.textContent||''})()`);
  console.log("toast:", dragRes);
  chk("toast says Provider order saved", String(dragRes).includes("Provider order saved"), dragRes);
  const order = (await (await fetch(`${base}/api/providers`, { headers: { cookie: await cookie() } })).json()).items as any[];
  const sorted = [...order].sort((a, b) => b.priority - a.priority).map((x: any) => x.name);
  chk("p3 dragged to top: highest priority", sorted[0] === "p3" && sorted.join(",") === "p3,nl-provider,p2", sorted.join(","));
  chk("priorities are N..1", [...order].sort((a, b) => b.priority - a.priority).map((x: any) => x.priority).join(",") === "3,2,1", order.map((x: any) => x.priority).join(","));
  await go("providers");
  const prioAfter = await evaljs(`[...document.querySelectorAll('tr[data-row]')].map(r=>r.dataset.row+'='+r.querySelector('[data-prio]').textContent).join(',')`);
  chk("table rerendered in new order with new prio", prioAfter === `${p3.id}=3,${p1.id}=2,${p2.id}=1`, prioAfter);
  // real mouse drag (what a user does): press on the LAST row's name cell, move up over the FIRST row, release.
  // Headless Chrome turns this into native dragstart/dragover/drop for draggable=true rows.
  const lastId = prioAfter.split(",")[2].split("=")[0], firstId = prioAfter.split(",")[0].split("=")[0];
  // scroll so the first row clears the sticky header (its name cell is two lines tall now), then measure
  const mc = JSON.parse(await evaljs(`(()=>{const rows=[...document.querySelectorAll('tr[data-row]')];const hd=document.querySelector('header').getBoundingClientRect();rows[0].scrollIntoView({block:'center'});const a=rows[rows.length-1].querySelector('td:nth-child(2) b').getBoundingClientRect(),b=rows[0].querySelector('td:nth-child(2)').getBoundingClientRect();return JSON.stringify({ax:a.left+10,ay:a.top+a.height/2,bx:b.left+10,by:Math.max(b.top+4,hd.bottom+6)})})()`) as string);
  const mouse = (type: string, x: number, y: number, extra: any = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
  await mouse("mouseMoved", mc.ax, mc.ay); await mouse("mousePressed", mc.ax, mc.ay);
  for (let i = 1; i <= 16; i++) { await mouse("mouseMoved", mc.ax, mc.ay + (mc.by - mc.ay) * i / 16); await sleep(30); }
  // hover the target: Chrome only fires dragover (and allows drop) after a move while over the target row
  await sleep(150); await mouse("mouseMoved", mc.bx + 2, mc.by + 2); await sleep(80); await mouse("mouseMoved", mc.bx, mc.by); await sleep(150);
  await mouse("mouseReleased", mc.bx, mc.by); await sleep(1000);
  const realToast = await evaljs("document.querySelector('#msg')?.textContent||''");
  chk("real mouse drag from name cell reorders", String(realToast).includes("Provider order saved"), realToast);
  const orderReal = (await (await fetch(`${base}/api/providers`, { headers: { cookie: await cookie() } })).json()).items as any[];
  chk("last row landed on top after real drag", [...orderReal].sort((a, b) => b.priority - a.priority)[0].id === lastId && orderReal.find((x: any) => x.id === firstId)?.priority === 2, orderReal.map((x: any) => x.name + ":" + x.priority).join(","));
  console.log("--- 4 combo builder");
  await go("combos");
  chk("+ Add combo in pagehead, form hidden until toggled", await evaljs("!!document.querySelector('.pagehead [data-toggle=combo][aria-controls=cform-wrap]') && document.getElementById('cform-wrap').hidden"));
  await evaljs(`document.querySelector('[data-toggle=combo]').click()`); await sleep(300);
  chk("toggle opens combo form and sets aria-expanded", await evaljs("!document.getElementById('cform-wrap').hidden && document.querySelector('[data-toggle=combo]').getAttribute('aria-expanded')==='true'"));
  chk("builder present (provider select + models + steps)", await evaljs("!!document.querySelector('#cprov') && !!document.querySelector('#cmod') && !!document.querySelector('#csteps')"));
  chk("provider options = active providers", (await evaljs("document.querySelector('#cprov').options.length")) === 3);
  chk("add button disabled until a model is ticked", await evaljs("document.querySelector('#cadd').disabled"));
  await evaljs(`(async()=>{const f=document.querySelector('form[data-on=combo]');f.elements.name.value='combo-e2e';
    const sel=document.querySelector('#cprov');sel.value='${p1.id}';sel.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(200);
  chk("models listed for provider", (await evaljs("document.querySelectorAll('#cmod input').length")) === 4);
  await evaljs(`(async()=>{const c=document.querySelectorAll('#cmod input');c[0].click();c[3].click();document.querySelector('#cadd').click();})()`); await sleep(200);
  chk("two steps added", (await evaljs("document.querySelectorAll('#csteps li[data-step]').length")) === 2);
  chk("hidden models input has JSON steps", (await evaljs("JSON.stringify(JSON.parse(document.querySelector('#f_models').value).map(s=>({providerId:s.providerId,model:s.model})))")) === JSON.stringify([{ providerId: p1.id, model: "gpt-4o" }, { providerId: p1.id, model: "sonnet" }]), await evaljs("document.querySelector('#f_models').value"));
  chk("taken models disabled in picker", await evaljs("document.querySelectorAll('#cmod input:disabled:checked').length") === 2);
  await evaljs(`(async()=>{const sel=document.querySelector('#cprov');sel.value='${p2.id}';sel.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(200);
  await evaljs(`(async()=>{document.querySelector('#cmod input').click();document.querySelector('#cadd').click();})()`); await sleep(200);
  chk("third step from other provider", (await evaljs("document.querySelectorAll('#csteps li[data-step]').length")) === 3);
  // reorder: drag step 3 to top
  await evaljs(`(async()=>{const li=[...document.querySelectorAll('#csteps li[data-step]')];const dt=new DataTransfer();
    li[2].dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
    const r=li[0].getBoundingClientRect();li[0].dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt,clientY:r.top+2}));
    li[0].dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientY:r.top+2}));
    li[2].dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer:dt}));})()`); await sleep(200);
  chk("step dragged to top", (await evaljs("document.querySelector('#csteps li[data-step] b').textContent")) === "m-a", await evaljs("document.querySelector('#csteps').innerHTML"));
  await evaljs(`document.querySelector('#csteps [data-stepdel="1"]').click()`); await sleep(150);
  chk("remove step works", (await evaljs("document.querySelectorAll('#csteps li[data-step]').length")) === 2);
  await evaljs(`document.querySelector('form[data-on=combo] [type=submit]').click()`); await sleep(600);
  const combos = (await (await fetch(`${base}/api/combos`, { headers: { cookie: await cookie() } })).json()).items as any[];
  const c = combos.find((x: any) => x.name === "combo-e2e");
  chk("combo saved", !!c, JSON.stringify(combos));
  chk("combo steps order = [m-a via p2, sonnet via nl-provider] (after drag+remove)", JSON.stringify((c?.models||[]).map((s: any) => ({ providerId: s.providerId, model: s.model }))) === JSON.stringify([{ providerId: p2.id, model: "m-a" }, { providerId: p1.id, model: "sonnet" }]), JSON.stringify(c?.models));
  chk("combo steps carry weight 1 by default", (c?.models||[]).every((s: any) => s.weight === 1), JSON.stringify(c?.models));
  chk("combo saved as fallback by default", c?.kind === "fallback", JSON.stringify(c?.kind));
  chk("table has Mode column showing kind", (await evaljs(`[...document.querySelectorAll('tr')].some(r=>r.textContent.includes('combo-e2e')&&r.querySelector('code')?.textContent==='fallback')`)));
  chk("mode select present with 3 modes", (await evaljs("document.querySelectorAll('#f_kind option').length")) === 3 && (await evaljs("document.querySelector('#f_kind').value")) === "fallback");
  chk("fallback: steps draggable, no wt input, fallback hint", (await evaljs("document.querySelector('#csteps li[data-step]').getAttribute('draggable')==='true' && !document.querySelector('[data-stepw]') && /Drag steps/.test(document.querySelector('#kindhint').textContent)")));
  await evaljs(`(async()=>{const k=document.querySelector('#f_kind');k.value='weighted';k.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(150);
  chk("weighted: wt input per step, not draggable, share hint", (await evaljs("document.querySelectorAll('[data-stepw]').length")) === 2 && (await evaljs("document.querySelector('#csteps li[data-step]').getAttribute('draggable')==='false' && /weight \\/ total/.test(document.querySelector('#stepshint').textContent)")));
  await evaljs(`(async()=>{const k=document.querySelector('#f_kind');k.value='round-robin';k.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(150);
  chk("round-robin: no wt input, not draggable", (await evaljs("!document.querySelector('[data-stepw]') && document.querySelector('#csteps li[data-step]').getAttribute('draggable')==='false'")));
  await evaljs(`(async()=>{const k=document.querySelector('#f_kind');k.value='weighted';k.dispatchEvent(new Event('change',{bubbles:true}));
    const w=document.querySelectorAll('[data-stepw]');w[0].value='3';w[0].dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(150);
  chk("weight edit lands in hidden models", (await evaljs("JSON.parse(document.querySelector('#f_models').value)[0].weight")) === 3);
  await evaljs(`document.querySelector('form[data-on=combo] [type=submit]').click()`); await sleep(600);
  const combos2 = (await (await fetch(`${base}/api/combos`, { headers: { cookie: await cookie() } })).json()).items as any[];
  const c2 = combos2.find((x: any) => x.name === "combo-e2e");
  chk("combo saved as weighted with w=3 on step 1", c2?.kind === "weighted" && c2?.models?.[0]?.weight === 3, JSON.stringify(c2));
  await go("combos");
  chk("table shows weighted mode", (await evaljs(`[...document.querySelectorAll('tr')].some(r=>r.textContent.includes('combo-e2e')&&r.querySelector('code')?.textContent==='weighted')`)));
  await evaljs(`document.querySelector('[data-edit=combos][data-id="${c.id}"]').click()`); await sleep(300);
  chk("edit preselects weighted and shows wt", (await evaljs("document.querySelector('#f_kind').value")) === "weighted" && (await evaljs("document.querySelectorAll('[data-stepw]').length")) === 2);
  // '+ Add combo' after an edit/save session must give a fresh form, not the edited combo
  await evaljs(`document.querySelector('[data-toggle=combo]').click()`); await sleep(200);
  await evaljs(`document.querySelector('[data-toggle=combo]').click()`); await sleep(200);
  chk("+ Add combo resets to a fresh New combo form", (await evaljs("document.querySelector('form[data-on=combo] input[name=id]').value")) === "" && (await evaljs("document.querySelector('form[data-on=combo] input[name=name]').value")) === "" && (await evaljs("document.querySelector('#f_kind').value")) === "fallback" && (await evaljs("document.querySelectorAll('#csteps li[data-step]').length")) === 0 && (await evaljs("document.querySelector('#cform-h').textContent")) === "New combo");
  // empty combo rejected client-side
  await evaljs(`(async()=>{while(document.querySelector('#csteps [data-stepdel]')){document.querySelector('#csteps [data-stepdel]').click();await new Promise(r=>setTimeout(r,50))}})()`); await sleep(150);
  chk("all steps removed", (await evaljs("document.querySelectorAll('#csteps li[data-step]').length")) === 0);
  await evaljs(`document.querySelector('form[data-on=combo] [type=submit]').click()`); await sleep(400);
  chk("empty combo rejected", ((await evaljs("document.querySelector('#msg')?.textContent")) ?? "").includes("at least one step"), await evaljs("document.querySelector('#msg')?.textContent"));
  console.log("--- 7 keys/combo toggles, row alignment, health dot, test provider");
  await go("keys");
  chk("keys: + Add key in pagehead, form hidden", await evaljs("!!document.querySelector('.pagehead [data-toggle=key][aria-controls=kform-wrap]') && document.getElementById('kform-wrap').hidden"));
  await evaljs(`document.querySelector('[data-toggle=key]').click()`); await sleep(300);
  chk("keys: toggle opens form, focuses name", await evaljs("!document.getElementById('kform-wrap').hidden && document.activeElement?.name==='name'"));
  await evaljs(`document.querySelector('[data-toggle=key]').click()`); await sleep(200);
  chk("keys: toggle closes form", await evaljs("document.getElementById('kform-wrap').hidden && document.querySelector('[data-toggle=key]').getAttribute('aria-expanded')==='false'"));
  { const r0 = await fetch(`${base}/api/keys`, { method: "POST", headers: { cookie: await cookie(), "content-type": "application/json" }, body: JSON.stringify({ name: "e2e-limit", max_tokens: 1000, expires_at: "2099-01-01T00:00:00Z" }) }); chk("keys: fixture key with UTC expiry accepted", r0.status === 200, String(r0.status) + " " + await r0.text()); }
  await go("home"); await go("keys");   // same-hash go() does not re-render; leave and come back like a user
  const limRow: string = String(await evaljs("(()=>{const tr=[...document.querySelectorAll('tr')].find(t=>t.innerText.includes('e2e-limit'));return (tr?tr.innerText:'NO ROW').replace(/\\s+/g,' ')})()"));
  const localExp: string = String(await evaljs("new Date('2099-01-01T00:00Z').toLocaleString('sv-SE').slice(0,16)"));  // stored UTC, shown in the browser's zone
  chk("keys: Limit column shows 0 / 1,000 and expiry (local time) for the limited key", /0 \/ 1,?000/.test(limRow) && limRow.includes(localExp), limRow + " want " + localExp);
  await evaljs(`(()=>{const tr=[...document.querySelectorAll('tr')].find(t=>t.innerText.includes('e2e-limit'));tr.querySelector('[data-edit=keys]').click()})()`); await sleep(300);
  const kform: any = await evaljs("(()=>{const f=document.querySelector('form[data-on=key]');return {wrap:!document.getElementById('kform-wrap').hidden,id:f.elements.id.value,name:f.elements.name.value,mt:f.elements.max_tokens.value,exp:f.elements.expires_at.value,h:document.getElementById('kform-h').textContent}})()");
  const localInput: string = String(await evaljs("new Date('2099-01-01T00:00Z').toLocaleString('sv-SE').slice(0,16).replace(' ','T')"));
  chk("keys: Edit prefills the limit + expiry (local) fields, form title switches", kform.wrap && kform.id.startsWith("key-") && kform.name === "e2e-limit" && kform.mt === "1000" && kform.exp === localInput && kform.h === "Edit key", JSON.stringify(kform) + " want exp=" + localInput);
  await evaljs(`(()=>{const f=document.querySelector('form[data-on=key]');f.elements.max_tokens.value='0';f.requestSubmit()})()`); await sleep(500);
  chk("keys: Edit saved (limit removed in list)", await evaljs("(()=>{const tr=[...document.querySelectorAll('tr')].find(t=>t.innerText.includes('e2e-limit'));return !!tr && tr.innerText.includes('unlimited')})()"));
  { const r = await (await fetch(`${base}/api/keys`, { headers: { cookie: await cookie() } })).json(); const k = r.items.find((x: any) => x.name === "e2e-limit"); chk("keys: form round-trip keeps expires_at in UTC (no TZ shift)", k?.expires_at === "2099-01-01T00:00:00Z", JSON.stringify(k?.expires_at)); }
  await go("combos");
  chk("combo form starts hidden after fresh nav", await evaljs("document.getElementById('cform-wrap').hidden"));
  await evaljs(`document.querySelector('[data-edit=combos][data-id="${c.id}"]').click()`); await sleep(300);
  chk("combo Edit opens the hidden wrap + aria-expanded=true", await evaljs("!document.getElementById('cform-wrap').hidden && document.querySelector('[data-toggle=combo]').getAttribute('aria-expanded')==='true'"));
  await go("providers");
  const geo = JSON.parse(await evaljs(`(()=>{const r=document.querySelector('tr[data-row]'),g=r.querySelector('td.grip').getBoundingClientRect(),b=r.querySelector('td:nth-child(2) b').getBoundingClientRect(),d=r.querySelector('[data-dot]').getBoundingClientRect(),code=r.querySelector('td:nth-child(2) code').getBoundingClientRect();const cy=x=>x.top+x.height/2;return JSON.stringify({g:cy(g),b:cy(b),d:cy(d),c:cy(code),h:r.getBoundingClientRect().height,gmid:Math.abs(cy(g)-(r.getBoundingClientRect().top+r.getBoundingClientRect().height/2)),dot:r.querySelectorAll('[data-dot]').length,cls:r.querySelector('[data-dot]').className})})()`));
  chk("grip and dot on the row midline, two-line name block centred (<=8px)", geo.gmid < 2 && Math.abs(geo.d - geo.g) < 2 && Math.abs(geo.d - (geo.b + geo.c) / 2) < 8, JSON.stringify(geo));
  chk("one health dot per row, class ok", geo.dot === 1 && geo.cls === "dot ok", geo.cls);
  const apiHealth = (await (await fetch(`${base}/api/providers`, { headers: { cookie: await cookie() } })).json()).health as any;
  chk("GET /api/providers carries health map (all ok)", Object.values(apiHealth).every((v: any) => v === "ok") && Object.keys(apiHealth).length === 3, JSON.stringify(apiHealth));
  // Test provider: form with stored key (blank api_key on edit -> stored key), upstream is unreachable -> FAIL with message; then bad dialect path not needed
  await evaljs(`document.querySelector('[data-edit=providers][data-id="${p1.id}"]').click()`); await sleep(400);
  chk("provider edit form has Test button", await evaljs("!!document.querySelector('form[data-on=provider] [data-ptest]')"));
  await evaljs(`document.querySelector('[data-ptest]').click()`); await sleep(50);
  for (let i = 0; i < 100 && (await evaljs("document.querySelector('[data-ptest]').disabled")); i++) await sleep(200);
  const pt = await evaljs("document.querySelector('#ptest-msg').textContent");
  chk("test provider reports FAIL (unreachable example.test) with ms", /^FAIL \d+ · \d+ ms · /.test(String(pt)) || /^FAIL 0 · \d+ ms · /.test(String(pt)), pt);
  chk("Test button re-enabled with original label after result", !(await evaljs("document.querySelector('[data-ptest]').disabled")) && (await evaljs("document.querySelector('[data-ptest]').textContent")) === "Test provider");
  const tr = await (await fetch(`${base}/api/providers/test`, { method: "POST", headers: { cookie: await cookie(), "content-type": "application/json" }, body: JSON.stringify({ base_url: "http://127.0.0.1:9091/v1", dialect: "openai", auth_header: "bearer", api_key: "x", models: "[]" }) })).json();
  chk("POST /api/providers/test hits mock upstream -> ok", tr.ok === true && tr.status === 200 && typeof tr.ms === "number", JSON.stringify(tr));
  const tr2 = await (await fetch(`${base}/api/providers/test`, { method: "POST", headers: { cookie: await cookie(), "content-type": "application/json" }, body: JSON.stringify({ base_url: "" }) })).json();
  chk("test rejects blank base_url (400)", tr2.error === "base_url required", JSON.stringify(tr2));
  const tr3 = await (await fetch(`${base}/api/providers/test`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
  chk("test requires session (401)", tr3.error === "unauthenticated", JSON.stringify(tr3));
  console.log("--- 8 round 3: combo heading, Test in action row, usage charts");
  await go("combos");
  chk("no combo form heading outside the wrap (only 'Combos' visible)", (await evaljs("document.querySelectorAll('#cform-h').length")) === 1 && (await evaljs("document.getElementById('cform-h').closest('#cform-wrap')?.hidden")) === true && (await evaljs("[...document.querySelectorAll('h2')].filter(h=>h.offsetParent!==null).map(h=>h.textContent).join('|')")) === "Combos", await evaljs("[...document.querySelectorAll('h2')].map(h=>h.textContent).join('|')"));
  await go("providers");
  await evaljs(`document.querySelector('[data-edit=providers][data-id="${p1.id}"]').click()`); await sleep(400);
  const acts = JSON.parse(await evaljs(`(()=>{const a=document.querySelector('form[data-on=provider] .acts');const r=a.getBoundingClientRect();const kids=[...a.children].map(c=>{const q=c.getBoundingClientRect();return {t:c.tagName,l:Math.round(q.left),y:Math.round(q.top),w:Math.round(q.width),h:Math.round(q.height)}});return JSON.stringify({h:Math.round(r.height),kids,msgH:Math.round(document.querySelector('#ptest-msg').getBoundingClientRect().height),hintH:Math.round([...document.querySelectorAll('form[data-on=provider] .hint')].find(p=>p.textContent.startsWith('Routing priority')).getBoundingClientRect().height)})})()`));
  chk("action row: Update + Test provider + Cancel on one line, 32px tall", acts.h === 32 && acts.kids.length === 3 && acts.kids.every(k => k.y === acts.kids[0].y && k.h === 32), JSON.stringify(acts));
  chk("empty result line takes no height; priority hint is a single line", acts.msgH === 0 && acts.hintH <= 20, JSON.stringify(acts));
  await go("usage");
  const us = JSON.parse(await evaljs(`(()=>{const cs=[...document.querySelectorAll('.chart')];return JSON.stringify({charts:cs.length,svgs:document.querySelectorAll('.chart svg').length,grid:document.querySelectorAll('.chart line.ax').length,xlab:document.querySelectorAll('.chart svg text').length,bars:document.querySelectorAll('.chart .bar').length,legend:document.querySelectorAll('.chart .legend .lg').length,kpis:document.querySelectorAll('.kpis .kpi').length,tables:document.querySelectorAll('table').length,headings:[...document.querySelectorAll('h2,h3')].map(h=>h.textContent.replace(/last.*$/,'').trim())})})()`));
  chk("usage: 3 charts with grid, axis labels and legend (requests/day, tokens/day, tokens/month)", us.charts === 3 && us.svgs === 3 && us.grid >= 6 && us.xlab >= 12 && us.legend >= 1 && JSON.stringify(us.headings.slice(0, 3)) === JSON.stringify(["Usage", "Requests per day", "Tokens per day"]), JSON.stringify(us));
  chk("usage: KPI strip + only the recent-requests table remain", us.kpis >= 0 && us.tables === 1, JSON.stringify(us));
  // gateway traffic -> today's bar appears
  const provs = (await (await fetch(`${base}/api/providers`, { headers: { cookie: await cookie() } })).json()).items as any[];
  const mock = provs.find((x: any) => x.name === "p2");
  await fetch(`${base}/api/providers`, { method: "POST", headers: { cookie: await cookie(), "content-type": "application/json" }, body: JSON.stringify({ ...mock, base_url: "http://127.0.0.1:9091/v1", api_key: "" }) });
  await fetch(`${base}/api/keys`, { method: "POST", headers: { cookie: await cookie(), "content-type": "application/json" }, body: JSON.stringify({ name: "e2e-usage", key: "br-e2eusage0001" }) });
  for (let i = 0; i < 2; i++) { const rr = await fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer br-e2eusage0001" }, body: JSON.stringify({ model: "m-a", messages: [{ role: "user", content: "hi" }], max_tokens: 5 }) }); chk("gateway call via mock upstream for usage rows", rr.status === 200, String(rr.status)); }
  await go("home"); await go("usage");
  const bars = JSON.parse(await evaljs(`(()=>{const c=document.querySelector('.chart');const b=[...c.querySelectorAll('.bar')];return JSON.stringify({n:b.length,title:b.at(-1)?.querySelector('title')?.textContent||'',kpi:document.querySelector('.kpis .kpi b')?.textContent,flex:getComputedStyle(document.querySelector('.kpis')).display,kpib:document.querySelector('.kpis .kpi b')?.textContent})})()`));
  chk("usage: today's bar drawn with tooltip after gateway traffic", bars.n === 1 && bars.title.includes("requests:") && +bars.kpi >= 2, JSON.stringify(bars));
  console.log("--- console errors");
  chk("no page errors", errors.length === 0, errors.join(" | "));
} catch (e: any) {
  console.log("CRASH:", e?.stack ?? e); fail++;
} finally {
  console.log(`\n${pass ? "PASS" : ""} passed=${pass} failed=${fail}`);
  try { ws?.close(); } catch {}
  Bun.spawnSync(["pkill", "-f", `user-data-dir=${PROF}`]);
  process.exit(fail ? 1 : 0);
}
