import { describe, it, expect } from "vitest";
import { schema_infer } from "../src/tools/schema_infer";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("schema_infer", () => {
  it("infers a simple flat object schema with all-required keys", async () => {
    const r: any = await schema_infer.handler(
      { samples: [{ a: 1, b: "x" }, { a: 2, b: "y" }] },
      env
    );
    expect(r.schema).toEqual({
      type: "object",
      properties: {
        a: { type: "integer" },
        b: { type: "string", enum: ["x", "y"] },
      },
      required: ["a", "b"],
    });
  });

  it("marks a key not required when it's missing from some samples", async () => {
    const r: any = await schema_infer.handler(
      { samples: [{ a: 1 }, { a: 2, b: "x" }] },
      env
    );
    expect(r.schema.required).toEqual(["a"]);
    expect(r.schema.properties.b).toEqual({ type: "string", enum: ["x"] });
  });

  it("detects nullable fields", async () => {
    const r: any = await schema_infer.handler(
      { samples: [{ a: 1 }, { a: null }] },
      env
    );
    expect(r.schema.properties.a).toEqual({ type: ["integer", "null"] });
    expect(r.schema.required).toEqual(["a"]); // present (as null) in every sample
  });

  it("detects low-cardinality string enums but not high-cardinality ones", async () => {
    const r: any = await schema_infer.handler(
      {
        samples: [
          { status: "open" },
          { status: "closed" },
          { status: "open" },
          { status: "pending" },
        ],
      },
      env
    );
    expect(r.schema.properties.status).toEqual({
      type: "string",
      enum: ["closed", "open", "pending"],
    });

    const r2: any = await schema_infer.handler(
      {
        samples: [
          { id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }, { id: "f" },
        ],
      },
      env
    );
    expect(r2.schema.properties.id).toEqual({ type: "string" });
  });

  it("unifies integer and float into number", async () => {
    const r: any = await schema_infer.handler(
      { samples: [{ v: 1 }, { v: 2.5 }] },
      env
    );
    expect(r.schema.properties.v).toEqual({ type: "number" });
  });

  it("infers array items by pooling elements", async () => {
    const r: any = await schema_infer.handler(
      { samples: [{ tags: ["a", "b"] }, { tags: ["c"] }] },
      env
    );
    expect(r.schema.properties.tags).toEqual({
      type: "array",
      items: { type: "string", enum: ["a", "b", "c"] },
    });
  });

  it("handles a top-level array of primitives", async () => {
    const r: any = await schema_infer.handler({ samples: [1, 2, 3] }, env);
    expect(r.schema).toEqual({ type: "integer" });
  });

  it("rejects empty samples array", async () => {
    await expect(schema_infer.handler({ samples: [] }, env)).rejects.toThrowError(
      /non-empty/
    );
  });

  it("rejects non-array samples", async () => {
    await expect(
      schema_infer.handler({ samples: { a: 1 } as any }, env)
    ).rejects.toThrowError(/non-empty array/);
  });

  it("rejects more than 1000 samples", async () => {
    const samples = Array.from({ length: 1001 }, (_, i) => ({ i }));
    await expect(schema_infer.handler({ samples }, env)).rejects.toThrowError(
      /1000 items/
    );
  });

  it("example in the registry actually works as documented", async () => {
    const r = await schema_infer.handler(schema_infer.example.input as any, env);
    expect(r).toEqual(schema_infer.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { samples: [{ a: 1, b: "x" }, { a: 2 }] };
    const a = await schema_infer.handler(input, env);
    const b = await schema_infer.handler(input, env);
    expect(a).toEqual(b);
  });
});
