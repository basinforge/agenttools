import { describe, it, expect } from "vitest";
import { json_diff_patch } from "../src/tools/json_diff_patch";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("json_diff_patch", () => {
  it("returns an empty patch for identical docs", async () => {
    const r: any = await json_diff_patch.handler(
      { doc_a: { a: 1, b: [1, 2] }, doc_b: { a: 1, b: [1, 2] } },
      env
    );
    expect(r).toEqual({ patch: [] });
  });

  it("detects object key add/remove/replace", async () => {
    const r: any = await json_diff_patch.handler(
      { doc_a: { a: 1, b: 2 }, doc_b: { a: 9, c: 3 } },
      env
    );
    expect(r.patch).toContainEqual({ op: "remove", path: "/b" });
    expect(r.patch).toContainEqual({ op: "add", path: "/c", value: 3 });
    expect(r.patch).toContainEqual({ op: "replace", path: "/a", value: 9 });
    expect(r.patch).toHaveLength(3);
  });

  it("handles nested objects and array growth/shrink", async () => {
    const r: any = await json_diff_patch.handler(
      { doc_a: { arr: [1, 2, 3] }, doc_b: { arr: [1, 2] } },
      env
    );
    expect(r.patch).toEqual([{ op: "remove", path: "/arr/2" }]);

    const r2: any = await json_diff_patch.handler(
      { doc_a: { arr: [1] }, doc_b: { arr: [1, 2, 3] } },
      env
    );
    expect(r2.patch).toEqual([
      { op: "add", path: "/arr/1", value: 2 },
      { op: "add", path: "/arr/2", value: 3 },
    ]);
  });

  it("handles root-level scalar replacement", async () => {
    const r: any = await json_diff_patch.handler({ doc_a: 1, doc_b: "one" }, env);
    expect(r.patch).toEqual([{ op: "replace", path: "", value: "one" }]);
  });

  it("escapes ~ and / in property names per JSON Pointer", async () => {
    const r: any = await json_diff_patch.handler(
      { doc_a: {}, doc_b: { "a/b~c": 1 } },
      env
    );
    expect(r.patch).toEqual([{ op: "add", path: "/a~1b~0c", value: 1 }]);
  });

  it("rejects missing doc_a or doc_b", async () => {
    await expect(
      json_diff_patch.handler({ doc_a: {} } as any, env)
    ).rejects.toThrowError(/doc_a and doc_b are required/);
  });

  it("rejects payloads over 1MB", async () => {
    const big = "x".repeat(1_100_000);
    await expect(
      json_diff_patch.handler({ doc_a: big, doc_b: "" }, env)
    ).rejects.toThrowError(/1MB/);
  });

  it("example in the registry actually works as documented", async () => {
    const r = await json_diff_patch.handler(json_diff_patch.example.input as any, env);
    expect(r).toEqual(json_diff_patch.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { doc_a: { a: [1, 2, { x: 1 }] }, doc_b: { a: [1, 3, { x: 2 }] } };
    const a = await json_diff_patch.handler(input, env);
    const b = await json_diff_patch.handler(input, env);
    expect(a).toEqual(b);
  });
});
