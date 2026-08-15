import { describe, it, expect } from "vitest";
import { file_material_diff } from "../src/tools/file_material_diff";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("file_material_diff", () => {
  it("identical texts are not materially different", async () => {
    const r: any = await file_material_diff.handler(
      { text_a: "hello\nworld", text_b: "hello\nworld" },
      env
    );
    expect(r.materially_different).toBe(false);
    expect(r.identical_after_normalization).toBe(true);
    expect(r.added_lines).toBe(0);
    expect(r.removed_lines).toBe(0);
  });

  it("whitespace-only differences are not material", async () => {
    const r: any = await file_material_diff.handler(
      { text_a: "hello   world\n  line two  ", text_b: "hello world\nline two" },
      env
    );
    expect(r.materially_different).toBe(false);
    expect(r.identical_after_normalization).toBe(true);
  });

  it("CRLF vs LF line endings are not material", async () => {
    const r: any = await file_material_diff.handler(
      { text_a: "a\r\nb\r\nc", text_b: "a\nb\nc" },
      env
    );
    expect(r.identical_after_normalization).toBe(true);
  });

  it("detects real content changes", async () => {
    const r: any = await file_material_diff.handler(
      { text_a: "line one\nline two\nline three", text_b: "line one\nline TWO changed\nline three" },
      env
    );
    expect(r.materially_different).toBe(true);
    expect(r.added_lines).toBe(1);
    expect(r.removed_lines).toBe(1);
    expect(r.change_summary.length).toBe(2);
  });

  it("ignore_case option treats case differences as non-material", async () => {
    const r: any = await file_material_diff.handler(
      { text_a: "Hello World", text_b: "hello world", options: { ignore_case: true } },
      env
    );
    expect(r.identical_after_normalization).toBe(true);
  });

  it("without ignore_case, case differences are material", async () => {
    const r: any = await file_material_diff.handler(
      { text_a: "Hello World", text_b: "hello world" },
      env
    );
    expect(r.identical_after_normalization).toBe(false);
  });

  it("ignore_blank_lines option drops blank lines before comparing", async () => {
    const r: any = await file_material_diff.handler(
      { text_a: "a\n\nb", text_b: "a\nb" },
      env
    );
    expect(r.identical_after_normalization).toBe(false); // blank line counts by default

    const r2: any = await file_material_diff.handler(
      { text_a: "a\n\nb", text_b: "a\nb", options: { ignore_blank_lines: true } },
      env
    );
    expect(r2.identical_after_normalization).toBe(true);
  });

  it("respects max_summary_lines cap", async () => {
    const a = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const b = Array.from({ length: 30 }, (_, i) => `changed ${i}`).join("\n");
    const r: any = await file_material_diff.handler(
      { text_a: a, text_b: b, options: { max_summary_lines: 5 } },
      env
    );
    expect(r.change_summary.length).toBe(5);
    expect(r.added_lines).toBe(30);
    expect(r.removed_lines).toBe(30);
  });

  it("rejects non-string inputs", async () => {
    await expect(
      file_material_diff.handler({ text_a: 1, text_b: "x" } as any, env)
    ).rejects.toThrowError(/string/);
  });

  it("rejects oversized input", async () => {
    const big = "a".repeat(1_000_001);
    await expect(
      file_material_diff.handler({ text_a: big, text_b: "x" }, env)
    ).rejects.toThrowError(/1MB/);
  });

  it("example in the registry actually works as documented", async () => {
    const r = await file_material_diff.handler(
      file_material_diff.example.input as any,
      env
    );
    expect(r).toEqual(file_material_diff.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { text_a: "foo\nbar\nbaz", text_b: "foo\nBAR\nbaz" };
    const a = await file_material_diff.handler(input, env);
    const b = await file_material_diff.handler(input, env);
    expect(a).toEqual(b);
  });
});
