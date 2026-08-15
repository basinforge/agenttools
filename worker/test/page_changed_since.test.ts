import { describe, it, expect, vi, afterEach } from "vitest";
import { page_changed_since, sha256Hex, normalizeHtmlToText } from "../src/tools/page_changed_since";
import { Env } from "../src/lib/types";

const env = {} as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeFakeDb(initial: { hash: string; checked_at: string } | null) {
  let store = initial;
  const calls: string[] = [];
  return {
    prepare(sql: string) {
      calls.push(sql);
      return {
        bind(...args: any[]) {
          return {
            async first() {
              return store;
            },
            async run() {
              store = { hash: args[2], checked_at: args[3] };
              return { success: true } as any;
            },
          };
        },
      };
    },
  } as any;
}

describe("page_changed_since", () => {
  it("hashes normalized text deterministically", async () => {
    const r: any = await page_changed_since.handler({ html: "<p>Hello   World</p>" }, env);
    expect(r.content_hash).toHaveLength(64);
    expect(r.normalized_length).toBe(normalizeHtmlToText("<p>Hello   World</p>").length);
    expect(r.changed).toBeNull();
  });

  it("changed is null when previous_hash omitted", async () => {
    const r: any = await page_changed_since.handler({ html: "<p>x</p>" }, env);
    expect(r.changed).toBeNull();
  });

  it("changed is true when previous_hash differs", async () => {
    const r: any = await page_changed_since.handler({ html: "<p>x</p>", previous_hash: "abc123" }, env);
    expect(r.changed).toBe(true);
  });

  it("changed is false when previous_hash matches", async () => {
    const first: any = await page_changed_since.handler({ html: "<p>stable content</p>" }, env);
    const second: any = await page_changed_since.handler(
      { html: "<p>stable content</p>", previous_hash: first.content_hash },
      env
    );
    expect(second.changed).toBe(false);
  });

  it("ignores markup-only differences (script/style stripped, whitespace collapsed)", async () => {
    const a: any = await page_changed_since.handler({ html: "<p>Same   text</p><script>x=1</script>" }, env);
    const b: any = await page_changed_since.handler({ html: "<style>.a{}</style><p>Same text</p>" }, env);
    expect(a.content_hash).toBe(b.content_hash);
  });

  it("fetches via guardedFetch when url is given", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<p>Remote content</p>", { status: 200 })));
    const r: any = await page_changed_since.handler({ url: "https://example.com/page" }, env);
    expect(r.content_hash).toHaveLength(64);
  });

  it("rejects when neither url nor html given", async () => {
    await expect(page_changed_since.handler({} as any, env)).rejects.toThrowError(/exactly one/);
  });

  it("rejects when both url and html given", async () => {
    await expect(
      page_changed_since.handler({ url: "https://example.com", html: "<p>x</p>" } as any, env)
    ).rejects.toThrowError(/exactly one/);
  });

  it("rejects state_key without url", async () => {
    await expect(
      page_changed_since.handler({ html: "<p>x</p>", state_key: "proj1" } as any, env)
    ).rejects.toThrowError(/state_key requires/);
  });

  it("rejects oversized html", async () => {
    await expect(page_changed_since.handler({ html: "a".repeat(1_000_001) } as any, env)).rejects.toThrowError(
      /1MB/
    );
  });

  it("stateful mode: detects change against stored hash", async () => {
    const priorHash = await sha256Hex(normalizeHtmlToText("<p>old version</p>"));
    const fakeEnv = { DB: makeFakeDb({ hash: priorHash, checked_at: "2026-01-01T00:00:00.000Z" }) } as unknown as Env;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<p>new version</p>", { status: 200 })));
    const r: any = await page_changed_since.handler(
      { url: "https://example.com/tracked", state_key: "proj1" },
      fakeEnv
    );
    expect(r.changed_since_last_check).toBe(true);
    expect(r.last_checked_at).toBe("2026-01-01T00:00:00.000Z");
  });

  it("stateful mode: no change when stored hash matches", async () => {
    const sameHash = await sha256Hex(normalizeHtmlToText("<p>same</p>"));
    const fakeEnv = { DB: makeFakeDb({ hash: sameHash, checked_at: "2026-01-01T00:00:00.000Z" }) } as unknown as Env;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<p>same</p>", { status: 200 })));
    const r: any = await page_changed_since.handler(
      { url: "https://example.com/tracked", state_key: "proj1" },
      fakeEnv
    );
    expect(r.changed_since_last_check).toBe(false);
  });

  it("stateful mode: null changed_since_last_check with no prior stored row", async () => {
    const fakeEnv = { DB: makeFakeDb(null) } as unknown as Env;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<p>first time</p>", { status: 200 })));
    const r: any = await page_changed_since.handler(
      { url: "https://example.com/tracked", state_key: "proj1" },
      fakeEnv
    );
    expect(r.changed_since_last_check).toBeNull();
    expect(r.last_checked_at).toBeNull();
  });

  it("stateful mode without D1 configured throws", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<p>x</p>", { status: 200 })));
    await expect(
      page_changed_since.handler({ url: "https://example.com/tracked", state_key: "proj1" }, {} as Env)
    ).rejects.toThrowError(/D1 binding/);
  });

  it("example in the registry actually works as documented", async () => {
    const r = await page_changed_since.handler(page_changed_since.example.input as any, env);
    expect(r).toEqual(page_changed_since.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { html: "<p>deterministic content</p>" };
    const a = await page_changed_since.handler(input, env);
    const b = await page_changed_since.handler(input, env);
    expect(a).toEqual(b);
  });
});
