import { describe, it, expect } from "vitest";
import { number_range_check } from "../src/tools/number_range_check";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("number_range_check", () => {
  it("passes when all constraints are satisfied", async () => {
    const r: any = await number_range_check.handler(
      { value: 50, spec: { min: 0, max: 100, integer_only: true } },
      env
    );
    expect(r).toEqual({ pass: true, violations: [] });
  });

  it("reports a max violation", async () => {
    const r: any = await number_range_check.handler(
      { value: 150, spec: { min: 0, max: 100 } },
      env
    );
    expect(r.pass).toBe(false);
    expect(r.violations).toEqual([{ constraint: "max", expected: "<= 100", actual: 150 }]);
  });

  it("reports multiple violations at once", async () => {
    const r: any = await number_range_check.handler(
      { value: 3.5, spec: { min: 10, integer_only: true } },
      env
    );
    expect(r.pass).toBe(false);
    expect(r.violations.map((v: any) => v.constraint).sort()).toEqual(["integer_only", "min"]);
  });

  it("handles exclusive bounds", async () => {
    const atBound: any = await number_range_check.handler(
      { value: 100, spec: { max: 100, max_exclusive: true } },
      env
    );
    expect(atBound.pass).toBe(false);
    const belowBound: any = await number_range_check.handler(
      { value: 99.999, spec: { max: 100, max_exclusive: true } },
      env
    );
    expect(belowBound.pass).toBe(true);
  });

  it("handles multiple_of", async () => {
    const ok: any = await number_range_check.handler(
      { value: 15, spec: { multiple_of: 5 } },
      env
    );
    expect(ok.pass).toBe(true);
    const bad: any = await number_range_check.handler(
      { value: 16, spec: { multiple_of: 5 } },
      env
    );
    expect(bad.pass).toBe(false);
  });

  it("handles allowed_values and forbidden_values", async () => {
    const notAllowed: any = await number_range_check.handler(
      { value: 4, spec: { allowed_values: [1, 2, 3] } },
      env
    );
    expect(notAllowed.pass).toBe(false);
    const forbidden: any = await number_range_check.handler(
      { value: 13, spec: { forbidden_values: [13] } },
      env
    );
    expect(forbidden.pass).toBe(false);
    expect(forbidden.violations[0].constraint).toBe("forbidden_values");
  });

  it("rejects a non-finite value", async () => {
    await expect(
      number_range_check.handler({ value: NaN, spec: {} }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a missing spec", async () => {
    await expect(
      number_range_check.handler({ value: 1 } as any, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects malformed multiple_of (zero)", async () => {
    await expect(
      number_range_check.handler({ value: 1, spec: { multiple_of: 0 } }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("example in the registry actually works as documented", async () => {
    const r = await number_range_check.handler(number_range_check.example.input as any, env);
    expect(r).toEqual(number_range_check.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { value: 42, spec: { min: 0, max: 100, multiple_of: 7 } };
    const a = await number_range_check.handler(input, env);
    const b = await number_range_check.handler(input, env);
    expect(a).toEqual(b);
  });
});
