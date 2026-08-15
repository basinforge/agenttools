import { describe, it, expect, vi, afterEach } from "vitest";
import { canonical_url_resolve, normalizeUrl } from "../src/tools/canonical_url_resolve";
import { Env } from "../src/lib/types";

const env = {} as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("normalizeUrl (pure, no network)", () => {
  it("lowercases the host", () => {
    expect(normalizeUrl("https://EXAMPLE.com/Path")).toBe("https://example.com/Path");
  });

  it("strips default https port 443", () => {
    expect(normalizeUrl("https://example.com:443/x")).toBe("https://example.com/x");
  });

  it("strips default http port 80", () => {
    expect(normalizeUrl("http://example.com:80/x")).toBe("http://example.com/x");
  });

  it("keeps non-default ports", () => {
    expect(normalizeUrl("https://example.com:8443/x")).toBe("https://example.com:8443/x");
  });

  it("strips utm_* params", () => {
    expect(normalizeUrl("https://example.com/x?utm_source=a&utm_medium=b&keep=1")).toBe(
      "https://example.com/x?keep=1"
    );
  });

  it("strips fbclid and gclid", () => {
    expect(normalizeUrl("https://example.com/x?fbclid=abc&gclid=def&keep=1")).toBe(
      "https://example.com/x?keep=1"
    );
  });

  it("strips the fragment", () => {
    expect(normalizeUrl("https://example.com/x#section")).toBe("https://example.com/x");
  });

  it("sorts remaining query params by key then value", () => {
    expect(normalizeUrl("https://example.com/x?b=2&a=2&a=1")).toBe("https://example.com/x?a=1&a=2&b=2");
  });

  it("removes an empty search string entirely (no trailing ?)", () => {
    expect(normalizeUrl("https://example.com/x?utm_source=only")).toBe("https://example.com/x");
  });

  it("is idempotent", () => {
    const once = normalizeUrl("https://EXAMPLE.com:443/x?utm_source=a&b=2&a=1#frag");
    const twice = normalizeUrl(once);
    expect(twice).toBe(once);
  });

  it("throws ToolError on malformed input", () => {
    expect(() => normalizeUrl("not a url")).toThrowError(/not a valid URL/);
  });
});

describe("canonical_url_resolve handler", () => {
  it("offline html mode: no fetch, redirect_chain empty, final_url == url", async () => {
    const r: any = await canonical_url_resolve.handler(
      {
        url: "https://example.com/article?utm_source=x",
        html: '<link rel="canonical" href="/article"/><meta property="og:url" content="https://example.com/article"/>',
      },
      env
    );
    expect(r.redirect_chain).toEqual([]);
    expect(r.final_url).toBe("https://example.com/article?utm_source=x");
    expect(r.rel_canonical).toBe("https://example.com/article");
    expect(r.og_url).toBe("https://example.com/article");
    expect(r.normalized_url).toBe("https://example.com/article");
  });

  it("resolves canonical/og:url with reversed attribute order", async () => {
    const r: any = await canonical_url_resolve.handler(
      {
        url: "https://example.com/x",
        html: '<meta content="https://example.com/canonical-og" property="og:url"/>',
      },
      env
    );
    expect(r.og_url).toBe("https://example.com/canonical-og");
  });

  it("returns null rel_canonical/og_url when absent", async () => {
    const r: any = await canonical_url_resolve.handler(
      { url: "https://example.com/x", html: "<p>no link/meta tags here</p>" },
      env
    );
    expect(r.rel_canonical).toBeNull();
    expect(r.og_url).toBeNull();
  });

  it("follows redirects and records the chain", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => {
        calls.push(u);
        if (u === "https://example.com/start") {
          return new Response(null, { status: 301, headers: { location: "https://example.com/middle" } });
        }
        if (u === "https://example.com/middle") {
          return new Response(null, { status: 302, headers: { location: "https://example.com/final" } });
        }
        return new Response("<p>done</p>", { status: 200 });
      })
    );
    const r: any = await canonical_url_resolve.handler({ url: "https://example.com/start" }, env);
    expect(r.redirect_chain).toEqual(["https://example.com/start", "https://example.com/middle"]);
    expect(r.final_url).toBe("https://example.com/final");
    expect(calls.length).toBe(3);
  });

  it("caps redirect following at 5 hops", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => {
        const n = parseInt(u.split("/").pop() || "0", 10);
        return new Response(null, { status: 302, headers: { location: `https://example.com/hop${n + 1}` } });
      })
    );
    const r: any = await canonical_url_resolve.handler({ url: "https://example.com/hop0" }, env);
    expect(r.redirect_chain.length).toBe(5);
  });

  it("rejects empty url", async () => {
    await expect(canonical_url_resolve.handler({ url: "" } as any, env)).rejects.toThrowError(/non-empty/);
  });

  it("rejects oversized html", async () => {
    await expect(
      canonical_url_resolve.handler({ url: "https://example.com", html: "a".repeat(1_000_001) } as any, env)
    ).rejects.toThrowError(/1MB/);
  });

  it("example in the registry actually works as documented", async () => {
    const r = await canonical_url_resolve.handler(canonical_url_resolve.example.input as any, env);
    expect(r).toEqual(canonical_url_resolve.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = {
      url: "https://example.com/x?b=2&a=1",
      html: '<link rel="canonical" href="https://example.com/x"/>',
    };
    const a = await canonical_url_resolve.handler(input, env);
    const b = await canonical_url_resolve.handler(input, env);
    expect(a).toEqual(b);
  });
});
