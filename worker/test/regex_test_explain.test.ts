import { describe, it, expect } from "vitest";
import { regex_test_explain } from "../src/tools/regex_test_explain";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("regex_test_explain", () => {
  it("matches a simple literal pattern", async () => {
    const r: any = await regex_test_explain.handler(
      { pattern: "abc", test_strings: ["xabcx", "xyz"] },
      env
    );
    expect(r.results[0]).toEqual({
      matches: true,
      match_count: 1,
      first_match: { text: "abc", index: 1, groups: [] },
    });
    expect(r.results[1]).toEqual({ matches: false, match_count: 0, first_match: null });
  });

  it("counts multiple matches with the g flag", async () => {
    const r: any = await regex_test_explain.handler(
      { pattern: "a", flags: "g", test_strings: ["banana"] },
      env
    );
    expect(r.results[0].match_count).toBe(3);
    expect(r.results[0].first_match.index).toBe(1);
  });

  it("returns named groups when the pattern has them", async () => {
    const r: any = await regex_test_explain.handler(
      { pattern: "(?<year>\\d{4})-(?<month>\\d{2})", test_strings: ["2026-08"] },
      env
    );
    expect(r.results[0].first_match.groups).toEqual({ year: "2026", month: "08" });
  });

  it("returns positional captures when groups are unnamed", async () => {
    const r: any = await regex_test_explain.handler(
      { pattern: "(\\d+)-(\\d+)", test_strings: ["12-34"] },
      env
    );
    expect(r.results[0].first_match.groups).toEqual(["12", "34"]);
  });

  it("explains anchors, classes, quantifiers, and groups", async () => {
    const r: any = await regex_test_explain.handler(
      { pattern: "^a+(b|c)?$", test_strings: ["a"] },
      env
    );
    expect(r.explanation).toContain("anchor: start (^)");
    expect(r.explanation).toContain("one or more");
    expect(r.explanation).toContain("capturing group");
    expect(r.explanation).toContain("alternation (|)");
    expect(r.explanation).toContain("zero or one");
    expect(r.explanation).toContain("anchor: end ($)");
  });

  it("rejects an invalid pattern with a 422", async () => {
    await expect(
      regex_test_explain.handler({ pattern: "a(b", test_strings: ["x"] }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects invalid flags", async () => {
    await expect(
      regex_test_explain.handler({ pattern: "a", flags: "z", test_strings: ["x"] }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a pattern over 500 chars", async () => {
    await expect(
      regex_test_explain.handler({ pattern: "a".repeat(501), test_strings: ["x"] }, env)
    ).rejects.toMatchObject({ status: 413 });
  });

  it("rejects a test string over 10000 chars", async () => {
    await expect(
      regex_test_explain.handler({ pattern: "a", test_strings: ["x".repeat(10001)] }, env)
    ).rejects.toMatchObject({ status: 413 });
  });

  it("rejects non-array test_strings", async () => {
    await expect(
      regex_test_explain.handler({ pattern: "a", test_strings: "x" as any }, env)
    ).rejects.toThrow();
  });

  it("example in the registry actually works as documented", async () => {
    const r = await regex_test_explain.handler(regex_test_explain.example.input as any, env);
    expect(r).toEqual(regex_test_explain.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { pattern: "(\\w+)@(\\w+)", flags: "g", test_strings: ["a@b c@d"] };
    const a = await regex_test_explain.handler(input, env);
    const b = await regex_test_explain.handler(input, env);
    expect(a).toEqual(b);
  });
});
