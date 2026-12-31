// Static preview of target/site-dist with Cloudflare-Pages-like trailing-slash handling. Usage: bun site/serve.ts <dir> [port]
const root = process.argv[2] ?? "target/site-dist", port = Number(process.argv[3] ?? 20997);
const types: Record<string, string> = { html: "text/html; charset=utf-8", css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png", txt: "text/plain; charset=utf-8", xml: "application/xml", json: "application/json", webmanifest: "application/manifest+json", wasm: "application/wasm", ico: "image/x-icon" };
const serve = async (req: Request) => {
  let p = decodeURIComponent(new URL(req.url).pathname);
  let file = root + p;
  if (p.endsWith("/")) file += "index.html";
  let body = await Bun.file(file).arrayBuffer().catch(() => null);
  if (!body && !p.endsWith("/")) { body = await Bun.file(file + "/index.html").arrayBuffer().catch(() => null); if (body) return Response.redirect(req.url + "/", 301); }
  if (!body) return new Response(await Bun.file(root + "/404.html").arrayBuffer(), { status: 404, headers: { "content-type": types.html } });
  const ext = file.split(".").pop() ?? "";
  return new Response(body, { headers: { "content-type": types[ext] ?? "application/octet-stream" } });
};
Bun.serve({ port, fetch: serve });
console.log(`preview ${root} at http://127.0.0.1:${port}/`);
