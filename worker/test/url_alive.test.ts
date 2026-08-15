import { describe, it, expect, vi, afterEach } from "vitest";
import { url_alive } from "../src/tools/url_alive";
import { Env } from "../src/lib/types";

const env = {} as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("url_alive", () => {
  it("reports alive:true for a 200 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200, headers: { "content-type": "text/html" } }))
    );
    const r: any = await url_alive.handler({ url: "https://example.com/" }, env);
    expect(r.alive).toBe(true);
    expect(r.status).toBe(200);
    expect(r.final_url).toBe("https://example.com/");
    expect(r.redirect_chain).toEqual([]);
    expect(typeof r.latency_ms).toBe("number");
  });

  it("reports alive:false for a 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    const r: any = await url_alive.handler({ url: "https://example.com/nope" }, env);
    expect(r.alive).toBe(false);
    expect(r.status).toBe(404);
  });

  it("reports alive:false for a 500", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    const r: any = await url_alive.handler({ url: "https://example.com/err" }, env);
    expect(r.alive).toBe(false);
  });

  it("follows redirects and records the chain", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => {
        if (u === "https://example.com/old") {
          return new Response(null, { status: 301, headers: { location: "https://example.com/new" } });
        }
        return new Response(null, { status: 200 });
      })
    );
    const r: any = await url_alive.handler({ url: "https://example.com/old" }, env);
    expect(r.redirect_chain).toEqual(["https://example.com/old"]);
    expect(r.final_url).toBe("https://example.com/new");
    expect(r.alive).toBe(true);
  });

  it("falls back to GET when HEAD returns 405", async () => {
    let sawHead = false;
    let sawGet = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: any) => {
        if (init.method === "HEAD") {
          sawHead = true;
          return new Response(null, { status: 405 });
        }
        sawGet = true;
        return new Response("body", { status: 200, headers: { "content-type": "text/plain" } });
      })
    );
    const r: any = await url_alive.handler({ url: "https://example.com/headless" }, env);
    expect(sawHead).toBe(true);
    expect(sawGet).toBe(true);
    expect(r.alive).toBe(true);
    expect(r.status).toBe(200);
  });

  it("falls back to GET when HEAD returns 501", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: any) =>
        init.method === "HEAD" ? new Response(null, { status: 501 }) : new Response(null, { status: 200 })
      )
    );
    const r: any = await url_alive.handler({ url: "https://example.com/x" }, env);
    expect(r.status).toBe(200);
  });

  it("includes content_length when present", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200, headers: { "content-length": "1234" } }))
    );
    const r: any = await url_alive.handler({ url: "https://example.com/x" }, env);
    expect(r.content_length).toBe(1234);
  });

  it("omits content_length when absent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    const r: any = await url_alive.handler({ url: "https://example.com/x" }, env);
    expect(r.content_length).toBeUndefined();
  });

  it("caps redirect following at 5 hops", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => {
        const n = parseInt(u.split("/").pop() || "0", 10);
        return new Response(null, { status: 302, headers: { location: `https://example.com/hop${n + 1}` } });
      })
    );
    const r: any = await url_alive.handler({ url: "https://example.com/hop0" }, env);
    expect(r.redirect_chain.length).toBe(5);
  });

  it("rejects empty url", async () => {
    await expect(url_alive.handler({ url: "" } as any, env)).rejects.toThrowError(/non-empty/);
  });

  it("rejects a private-host url via the fetch guard", async () => {
    await expect(url_alive.handler({ url: "http://127.0.0.1/" } as any, env)).rejects.toThrowError(
      /private|loopback/
    );
  });

  it("example in the registry actually works as documented (ignoring runtime-only latency_ms)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200, headers: { "content-type": "text/html" } }))
    );
    const r: any = await url_alive.handler(url_alive.example.input as any, env);
    const { latency_ms, ...rest } = r;
    expect(rest).toEqual(url_alive.example.output);
    expect(typeof latency_ms).toBe("number");
  });

  it("determinism (excluding latency_ms): same input twice gives identical shape", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    const input = { url: "https://example.com/x" };
    const a: any = await url_alive.handler(input, env);
    const b: any = await url_alive.handler(input, env);
    const { latency_ms: _a, ...restA } = a;
    const { latency_ms: _b, ...restB } = b;
    expect(restA).toEqual(restB);
  });
});
