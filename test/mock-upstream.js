// Mock OpenAI-style upstream for bloodrouter e2e. Bun. Port 9091.
// POST /v1/chat/completions -> SSE chunks (openai chunk shape) or JSON when stream=false.
// GET /v1/models -> list.
// Echoes back Authorization header in the first chunk so tests can verify key injection.
const port = 9091;
Bun.serve({
  port, hostname: "127.0.0.1", idleTimeout: 120, // mock-slow streams a 35 s silent gap; Bun's default 10 s would cut the mock itself
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/v1/models") {
      return Response.json({ object: "list", data: [{ id: "mock-1", object: "model" }] });
    }
    if (u.pathname === "/v1/messages") return anthropic(req, u);
    if (u.pathname !== "/v1/chat/completions") return new Response("nope", { status: 404 });
    const auth = req.headers.get("authorization") ?? "";
    const body = await req.json().catch(() => ({}));
    const model = body.model ?? "?";
    // first system message text (first 200 chars) so tests can verify plugin injection
    const sysMsg = (body.messages ?? []).find((m) => m.role === "system");
    const sys = typeof sysMsg?.content === "string" ? sysMsg.content.slice(0, 200) : "";
    // last non-assistant message text (first 200 chars) so tests can verify Loop Guard notes
    const lastMsg = [...(body.messages ?? [])].reverse().find((m) => m.role !== "assistant");
    const flat = (c) => typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b?.text ?? b?.content ?? "").join("|") : "";
    const last = flat(lastMsg?.content).slice(0, 200);
    if (last.includes("ROUTER NOTE")) console.log("LOOPGUARD", JSON.stringify({ role: lastMsg?.role, last }));
    if (model === "mock-fail") return Response.json({ error: { message: "mock exploded" } }, { status: 500 });
    if (!body.stream) {
      return Response.json({
        id: "chatcmpl-mock", object: "chat.completion", model,
        choices: [{ index: 0, message: { role: "assistant", content: `hello from ${model}` }, finish_reason: "stop" }],
        usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
      });
    }
    const enc = new TextEncoder();
    const includeUsage = !!body.stream_options?.include_usage;
    const chunk = (delta, finish, usage) => `data: ${JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason: finish ?? null }], ...(usage ? { usage } : {}) })}\n\n`;
    const gapMs = model === "mock-slow" ? 35_000 : 200;
    const stream = new ReadableStream({
      async start(c) {
        c.enqueue(enc.encode(`data: ${JSON.stringify({ auth, sys, last })}\n\n`));
        c.enqueue(enc.encode(chunk({ role: "assistant", content: "hello " })));
        await Bun.sleep(gapMs);
        c.enqueue(enc.encode(chunk({ content: "from " })));
        await Bun.sleep(200);
        c.enqueue(enc.encode(chunk({ content: model })));
        c.enqueue(enc.encode(chunk({}, "stop")));
        if (includeUsage) c.enqueue(enc.encode(chunk({}, null, { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 })));
        c.enqueue(enc.encode("data: [DONE]\n\n"));
        c.close();
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
  },
});
// Anthropic-dialect mock: SSE events or a message body. Echoes x-api-key in the first text.
function anthropic(req, u) {
  const apiKey = req.headers.get("x-api-key") ?? "";
  return req.json().catch(() => ({})).then((body) => {
    const model = body.model ?? "?";
    const usage = { input_tokens: 5, output_tokens: 2 };
    if (!body.stream) {
      return Response.json({
        id: "msg_mock", type: "message", role: "assistant", model,
        content: [{ type: "text", text: `claude says ${apiKey}` }],
        stop_reason: "end_turn", stop_sequence: null, usage,
      });
    }
    const enc = new TextEncoder();
    const ev = (o) => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`;
    const stream = new ReadableStream({
      async start(c) {
        c.enqueue(enc.encode(ev({ type: "message_start", message: { id: "msg_mock", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, sys: String(body.system ?? "").slice(0, 200), usage: { input_tokens: 5, output_tokens: 0 } } })));
        c.enqueue(enc.encode(ev({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })));
        c.enqueue(enc.encode(ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `claude says ${apiKey} ` } })));
        await Bun.sleep(100);
        c.enqueue(enc.encode(ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: model } })));
        c.enqueue(enc.encode(ev({ type: "content_block_stop", index: 0 })));
        c.enqueue(enc.encode(ev({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } })));
        c.enqueue(enc.encode(ev({ type: "message_stop" })));
        c.close();
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream" } });
  });
}
console.log("mock upstream on", port);
