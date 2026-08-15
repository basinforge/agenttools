import { describe, it, expect } from "vitest";
import { record_validate } from "../src/tools/record_validate";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("record_validate", () => {
  it("passes clean records with no errors", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{ name: "Ada", age: 36 }],
        rules: { fields: { name: { required: true, type: "string" }, age: { type: "number", min: 0 } } },
      },
      env
    );
    expect(r).toEqual({ valid_count: 1, invalid_count: 0, errors: [] });
  });

  it("flags missing required fields", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{}],
        rules: { fields: { name: { required: true, type: "string" } } },
      },
      env
    );
    expect(r.invalid_count).toBe(1);
    expect(r.errors[0]).toMatchObject({ record_index: 0, field: "name", rule: "required" });
  });

  it("flags type mismatches", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{ age: "not a number" }],
        rules: { fields: { age: { type: "number" } } },
      },
      env
    );
    expect(r.errors[0]).toMatchObject({ field: "age", rule: "type" });
  });

  it("flags numeric min/max violations", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{ age: -1 }, { age: 999 }],
        rules: { fields: { age: { type: "number", min: 0, max: 130 } } },
      },
      env
    );
    expect(r.errors.map((e: any) => e.rule)).toEqual(["min", "max"]);
  });

  it("flags pattern mismatches using safe RegExp construction", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{ email: "not-an-email" }],
        rules: { fields: { email: { type: "string", pattern: "^[^@]+@[^@]+\\.[^@]+$" } } },
      },
      env
    );
    expect(r.errors[0]).toMatchObject({ field: "email", rule: "pattern" });
  });

  it("rejects an invalid regex pattern with an actionable error, no eval", async () => {
    await expect(
      record_validate.handler(
        {
          records: [{ x: "y" }],
          rules: { fields: { x: { type: "string", pattern: "(unterminated" } } },
        },
        env
      )
    ).rejects.toThrowError(/regular expression/);
  });

  it("flags enum violations", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{ status: "unknown" }],
        rules: { fields: { status: { enum: ["active", "inactive"] } } },
      },
      env
    );
    expect(r.errors[0]).toMatchObject({ field: "status", rule: "enum" });
  });

  it("evaluates cross-field rules", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{ start: 10, end: 5 }],
        rules: { cross_field: [{ field_a: "start", op: "lte", field_b: "end" }] },
      },
      env
    );
    expect(r.errors[0]).toMatchObject({ field: "start/end", rule: "cross_field:lte" });
  });

  it("cross-field rule passes when the comparison holds", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{ start: 1, end: 5 }],
        rules: { cross_field: [{ field_a: "start", op: "lte", field_b: "end" }] },
      },
      env
    );
    expect(r).toEqual({ valid_count: 1, invalid_count: 0, errors: [] });
  });

  it("skips optional absent fields without error", async () => {
    const r: any = await record_validate.handler(
      {
        records: [{}],
        rules: { fields: { nickname: { type: "string" } } },
      },
      env
    );
    expect(r).toEqual({ valid_count: 1, invalid_count: 0, errors: [] });
  });

  it("rejects non-array records", async () => {
    await expect(
      record_validate.handler({ records: {}, rules: {} } as any, env)
    ).rejects.toThrowError(/array/);
  });

  it("rejects malformed cross_field rule entries", async () => {
    await expect(
      record_validate.handler(
        { records: [{}], rules: { cross_field: [{ field_a: "a" }] } } as any,
        env
      )
    ).rejects.toThrowError(/cross_field/);
  });

  it("flags a non-object record", async () => {
    const r: any = await record_validate.handler(
      { records: ["not-an-object"], rules: {} } as any,
      env
    );
    expect(r.invalid_count).toBe(1);
    expect(r.errors[0].rule).toBe("record_type");
  });

  it("example in the registry actually works as documented", async () => {
    const r = await record_validate.handler(record_validate.example.input as any, env);
    expect(r).toEqual(record_validate.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = {
      records: [{ name: "Ada", age: 36 }, { name: "", age: -5 }],
      rules: { fields: { name: { required: true, type: "string" }, age: { type: "number", min: 0 } } },
    };
    const a = await record_validate.handler(input, env);
    const b = await record_validate.handler(input, env);
    expect(a).toEqual(b);
  });
});
