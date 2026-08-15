import { describe, it, expect } from "vitest";
import { api_endpoint_probe, probeEndpoint, FetchFn } from "../src/tools/api_endpoint_probe";
import { Env } from "../src/lib/types";
import { GuardedResponse } from "../src/lib/fetch_guard";

const env = {} as Env;

function mockResponse(overrides: Partial<GuardedResponse> = {}): GuardedResponse {
  return {
    status: 200,
    headers: new Headers(),
    text: "",
    truncated: false,
    finalUrl: "https://api.example.com/v1/status",
    latencyMs: 12,
    ...overrides,
  };
}

describe("api_endpoint_probe", () => {
  it("reports a simple 200 response with CORS and content-type", async () => {
    const fetchImpl: FetchFn = async () =>
      mockResponse({
        headers: new Headers({
          "content-type": "application/json",
          "access-control-allow-origin": "*",
          server: "cloudflare",
        }),
      });
    const r = await probeEndpoint("https://api.example.com/v1/status", "GET", fetchImpl);
    expect(r).toEqual({
      alive: true,
      status: 200,
      latency_ms: 12,
      content_type: "application/json",
      cors: { allow_origin: "*", allow_methods: null, allow_headers: null },
      auth_challenge: null,
      redirect_chain: [],
      server_header: "cloudflare",
    });
  });

  it("parses a 401 WWW-Authenticate challenge", async () => {
    const fetchImpl: FetchFn = async () =>
      mockResponse({
        status: 401,
        headers: new Headers({ "www-authenticate": 'Bearer realm="api"' }),
      });
    const r = await probeEndpoint("https://api.example.com/secure", "GET", fetchImpl);
    expect(r.auth_challenge).toEqual({ scheme: "Bearer", realm: "api" });
    expect(r.alive).toBe(true);
    expect(r.status).toBe(401);
  });

  it("follows a redirect chain manually, up to 5 hops", async () => {
    let call = 0;
    const fetchImpl: FetchFn = async (url) => {
      call++;
      if (call <= 3) {
        return mockResponse({
          status: 302,
          headers: new Headers({ location: `https://api.example.com/hop${call}` }),
        });
      }
      return mockResponse({ status: 200, headers: new Headers({ "content-type": "text/plain" }) });
    };
    const r = await probeEndpoint("https://api.example.com/start", "GET", fetchImpl);
    expect(r.redirect_chain).toHaveLength(3);
    expect(r.redirect_chain[0]).toEqual({ status: 302, location: "https://api.example.com/hop1" });
    expect(r.status).toBe(200);
  });

  it("stops after 5 redirects", async () => {
    const fetchImpl: FetchFn = async () =>
      mockResponse({ status: 302, headers: new Headers({ location: "https://api.example.com/loop" }) });
    const r = await probeEndpoint("https://api.example.com/loop", "GET", fetchImpl);
    expect(r.redirect_chain.length).toBeLessThanOrEqual(5);
  });

  it("returns alive:false on a network-level failure instead of throwing", async () => {
    const fetchImpl: FetchFn = async () => {
      throw new Error("connection refused");
    };
    const r = await probeEndpoint("https://api.example.com/down", "GET", fetchImpl);
    expect(r.alive).toBe(false);
    expect(r.status).toBeNull();
  });

  it("sums latency across redirect hops", async () => {
    let call = 0;
    const fetchImpl: FetchFn = async () => {
      call++;
      if (call === 1) {
        return mockResponse({ status: 302, headers: new Headers({ location: "https://api.example.com/next" }), latencyMs: 10 });
      }
      return mockResponse({ status: 200, headers: new Headers(), latencyMs: 15 });
    };
    const r = await probeEndpoint("https://api.example.com/start", "GET", fetchImpl);
    expect(r.latency_ms).toBe(25);
  });

  it("rejects a non-GET/HEAD/OPTIONS method at the handler layer", async () => {
    await expect(
      api_endpoint_probe.handler({ url: "https://api.example.com/", method: "POST" }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a missing url at the handler layer", async () => {
    await expect(api_endpoint_probe.handler({} as any, env)).rejects.toThrow();
  });

  it("rejects a private-host url before any fetch happens", async () => {
    await expect(
      probeEndpoint("http://169.254.169.254/latest/meta-data/", "GET", async () => {
        throw new Error("should not be called");
      })
    ).rejects.toThrow();
  });

  it("example matches a mocked fetch shaped like the documented response", async () => {
    const fetchImpl: FetchFn = async () =>
      mockResponse({
        status: 200,
        headers: new Headers({
          "content-type": "application/json",
          "access-control-allow-origin": "*",
          server: "cloudflare",
        }),
        latencyMs: 12,
      });
    const input = api_endpoint_probe.example.input as { url: string; method: string };
    const r = await probeEndpoint(input.url, input.method, fetchImpl);
    expect(r).toEqual(api_endpoint_probe.example.output);
  });

  it("determinism: same mocked input twice gives identical output", async () => {
    const fetchImpl: FetchFn = async () =>
      mockResponse({ headers: new Headers({ "content-type": "text/html" }) });
    const a = await probeEndpoint("https://api.example.com/x", "GET", fetchImpl);
    const b = await probeEndpoint("https://api.example.com/x", "GET", fetchImpl);
    expect(a).toEqual(b);
  });
});
