import { Hono, Context, Next } from "hono";
import { paymentMiddleware } from "x402-hono";
import { Env, ToolError } from "./lib/types";
import { tools, toolByName } from "./tools";
import { logCall, callsToday } from "./lib/log";
import { identifyCaller } from "./lib/caller";
import { handleMcp } from "./lib/mcp";

const app = new Hono<{ Bindings: Env }>();

// ---------------------------------------------------------------------------
// Catalog — the machine-readable storefront. Free, no auth.
// ---------------------------------------------------------------------------
app.get("/", (c) =>
  c.json({
    name: "agenttools",
    description:
      "Tiny, deterministic, pay-per-call utilities for AI agents. Free tier via " +
      "x-api-key header; anonymous calls are paid per-request via x402 (USDC). " +
      "MCP server at POST /mcp. Each tool: POST /t/{name} with a JSON body.",
    payment: { protocol: "x402", network: c.env.X402_NETWORK, note: "402 response carries terms" },
    tools: tools.map((t) => ({
      name: t.name,
      endpoint: `/t/${t.name}`,
      price: t.price,
      description: t.description,
      input_schema: t.inputSchema,
      example: t.example,
    })),
  })
);

// ---------------------------------------------------------------------------
// x402 payment gate for anonymous callers on /t/*.
// Free-tier callers (valid x-api-key) bypass payment but face a daily quota.
// If PAY_TO_ADDRESS is unset (local dev), payments are disabled entirely.
// ---------------------------------------------------------------------------
let paidGate: ((c: Context, next: Next) => Promise<void | Response>) | null = null;
let paidGateKey = "";

function getPaidGate(env: Env) {
  const key = `${env.PAY_TO_ADDRESS}|${env.X402_NETWORK}`;
  if (!paidGate || paidGateKey !== key) {
    const routes: Record<string, object> = {};
    for (const t of tools) {
      routes[`/t/${t.name}`] = {
        price: t.price,
        network: env.X402_NETWORK,
        config: { description: t.description },
      };
    }
    paidGate = paymentMiddleware(
      env.PAY_TO_ADDRESS as `0x${string}`,
      routes as any,
      { url: env.FACILITATOR_URL as `${string}://${string}` }
    );
    paidGateKey = key;
  }
  return paidGate;
}

app.use("/t/*", async (c, next) => {
  const caller = identifyCaller(c);
  c.set("caller" as never, caller as never);

  if (caller.freeTier) {
    const quota = parseInt(c.env.FREE_DAILY_QUOTA || "1000", 10);
    const used = await callsToday(c.env, caller.id);
    if (used >= quota) {
      return c.json(
        { error: "free-tier daily quota exceeded; pay per call via x402 or wait until UTC midnight" },
        429
      );
    }
    return next();
  }

  if (!c.env.PAY_TO_ADDRESS) return next(); // dev mode: payments disabled
  return getPaidGate(c.env)(c, next);
});

// ---------------------------------------------------------------------------
// Tool routes — generated from the registry. Every call is logged to D1.
// ---------------------------------------------------------------------------
app.post("/t/:name", async (c) => {
  const started = Date.now();
  const tool = toolByName.get(c.req.param("name"));
  if (!tool) return c.json({ error: "unknown tool; GET / lists all tools" }, 404);

  const caller =
    (c.get("caller" as never) as ReturnType<typeof identifyCaller>) ?? identifyCaller(c);
  const paid = !caller.freeTier && Boolean(c.req.header("x-payment"));

  let status = 200;
  let body: unknown;
  try {
    const input = await c.req.json().catch(() => {
      throw new ToolError("request body must be JSON");
    });
    body = await tool.handler(input, c.env);
  } catch (e) {
    if (e instanceof ToolError) {
      status = e.status;
      body = { error: e.message };
    } else {
      console.error(`tool ${tool.name} crashed:`, e);
      status = 500;
      body = { error: "internal error" };
    }
  }

  c.executionCtx.waitUntil(
    logCall(c.env, {
      tool: tool.name,
      caller: caller.id,
      paid,
      success: status < 400,
      status,
      latency_ms: Date.now() - started,
      is_self: caller.isSelf,
    })
  );

  return c.json(body as object, status as 200);
});

// ---------------------------------------------------------------------------
// MCP server (free tier only for now: MCP clients present an API key).
// Anonymous MCP without a key is rejected with pointer to the paid HTTP API.
// ---------------------------------------------------------------------------
app.post("/mcp", async (c) => {
  const caller = identifyCaller(c);
  if (!caller.freeTier && c.env.PAY_TO_ADDRESS) {
    return c.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32001,
          message:
            "MCP access needs a free API key (x-api-key header). Get one at GET / . " +
            "Anonymous pay-per-call is available on the plain HTTP endpoints /t/{name} via x402.",
        },
      },
      401
    );
  }

  const started = Date.now();
  const rpc = await c.req.json().catch(() => null);
  if (!rpc) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400);

  const response = await handleMcp(rpc, c.env);

  if (rpc.method === "tools/call") {
    c.executionCtx.waitUntil(
      logCall(c.env, {
        tool: `mcp:${rpc.params?.name ?? "?"}`,
        caller: caller.id,
        paid: false,
        success: true,
        status: 200,
        latency_ms: Date.now() - started,
        is_self: caller.isSelf,
      })
    );
  }

  if (response === null) return c.body(null, 202);
  return c.json(response);
});

app.get("/healthz", (c) => c.json({ ok: true, tools: tools.length }));

export default app;
