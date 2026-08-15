import { describe, it, expect } from "vitest";
import { json_query } from "../src/tools/json_query";
import { Env } from "../src/lib/types";

const env = {} as Env;

const sample = {
  store: {
    book: [
      { title: "A", price: 10, tags: ["x", "y"] },
      { title: "B", price: 20, tags: ["z"] },
    ],
  },
};

describe("json_query", () => {
  it("resolves the root", async () => {
    const r: any = await json_query.handler({ json: sample, path: "$" }, env);
    expect(r).toEqual({ matches: [sample], count: 1 });
  });

  it("resolves dot key paths", async () => {
    const r: any = await json_query.handler(
      { json: sample, path: "$.store.book" },
      env
    );
    expect(r.count).toBe(1);
    expect(r.matches[0]).toHaveLength(2);
  });

  it("resolves wildcard fan-out", async () => {
    const r: any = await json_query.handler(
      { json: sample, path: "$.store.book[*].title" },
      env
    );
    expect(r).toEqual({ matches: ["A", "B"], count: 2 });
  });

  it("resolves negative index", async () => {
    const r: any = await json_query.handler(
      { json: sample, path: "$.store.book[-1].title" },
      env
    );
    expect(r).toEqual({ matches: ["B"], count: 1 });
  });

  it("resolves slices", async () => {
    const r: any = await json_query.handler(
      { json: [10, 20, 30, 40], path: "$[1:3]" },
      env
    );
    expect(r).toEqual({ matches: [20, 30], count: 2 });
  });

  it("resolves bracket-quoted keys", async () => {
    const r: any = await json_query.handler(
      { json: sample, path: "$['store']['book'][0]['title']" },
      env
    );
    expect(r).toEqual({ matches: ["A"], count: 1 });
  });

  it("returns empty matches for a path that resolves to nothing", async () => {
    const r: any = await json_query.handler(
      { json: sample, path: "$.store.missing.deeper" },
      env
    );
    expect(r).toEqual({ matches: [], count: 0 });
  });

  it("rejects recursive descent", async () => {
    await expect(
      json_query.handler({ json: sample, path: "$..title" }, env)
    ).rejects.toThrowError(/recursive descent/);
  });

  it("rejects a path not starting with $", async () => {
    await expect(
      json_query.handler({ json: sample, path: "store.book" }, env)
    ).rejects.toThrowError(/must start with/);
  });

  it("rejects unsupported filter expressions", async () => {
    await expect(
      json_query.handler({ json: sample, path: "$.store.book[?(@.price>10)]" }, env)
    ).rejects.toThrowError(/unsupported path segment/);
  });

  it("rejects payloads over 1MB", async () => {
    const big = { s: "x".repeat(1_100_000) };
    await expect(
      json_query.handler({ json: big, path: "$.s" }, env)
    ).rejects.toThrowError(/1MB/);
  });

  it("example in the registry actually works as documented", async () => {
    const r = await json_query.handler(json_query.example.input as any, env);
    expect(r).toEqual(json_query.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { json: sample, path: "$.store.book[*].tags[*]" };
    const a = await json_query.handler(input, env);
    const b = await json_query.handler(input, env);
    expect(a).toEqual(b);
  });
});
