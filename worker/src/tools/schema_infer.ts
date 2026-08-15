import { Tool, ToolError } from "../lib/types";

/**
 * Tool #4 — sample JSON values -> inferred JSON Schema. Hand-rolled, no
 * dependency. Recurses through the sample set: unions types across all
 * samples at each position, marks a key required only if every object
 * sample at that position has it (as an own property, null counts as
 * present), flags nullability when any sample at that position is null,
 * and adds an `enum` for string-only fields with <=5 distinct values.
 */

type JsonType = "null" | "boolean" | "integer" | "number" | "string" | "array" | "object";

const TYPE_ORDER: JsonType[] = ["boolean", "integer", "number", "string", "array", "object"];

function jsonType(v: unknown): JsonType {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  if (t === "number") return Number.isInteger(v) ? "integer" : "number";
  if (t === "boolean") return "boolean";
  if (t === "string") return "string";
  return "object";
}

function inferSchema(values: unknown[]): Record<string, unknown> {
  if (values.length === 0) return {};

  const typesPresent = new Set(values.map(jsonType));
  // an integer sample alongside a float sample is just "number"
  if (typesPresent.has("integer") && typesPresent.has("number")) {
    typesPresent.delete("integer");
  }
  const nullable = typesPresent.has("null");
  const coreTypes = TYPE_ORDER.filter((t) => typesPresent.has(t));

  const schema: Record<string, unknown> = {};
  const typeList: string[] = nullable ? [...coreTypes, "null"] : coreTypes;
  if (typeList.length === 0) {
    schema.type = "null";
  } else {
    schema.type = typeList.length === 1 ? typeList[0] : typeList;
  }

  if (coreTypes.length === 1 && coreTypes[0] === "object") {
    const objectValues = values.filter(
      (v) => jsonType(v) === "object"
    ) as Record<string, unknown>[];
    const keyOrder: string[] = [];
    for (const obj of objectValues) {
      for (const k of Object.keys(obj)) {
        if (!keyOrder.includes(k)) keyOrder.push(k);
      }
    }
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const k of keyOrder) {
      const presentIn = objectValues.filter((o) =>
        Object.prototype.hasOwnProperty.call(o, k)
      );
      if (presentIn.length === objectValues.length) required.push(k);
      properties[k] = inferSchema(presentIn.map((o) => o[k]));
    }
    schema.properties = properties;
    if (required.length > 0) schema.required = required;
  } else if (coreTypes.length === 1 && coreTypes[0] === "array") {
    const arrayValues = values.filter((v) => jsonType(v) === "array") as unknown[][];
    schema.items = inferSchema(arrayValues.flat());
  } else if (coreTypes.length === 1 && coreTypes[0] === "string") {
    const strs = values.filter((v) => typeof v === "string") as string[];
    const distinct = Array.from(new Set(strs)).sort();
    if (distinct.length > 0 && distinct.length <= 5) {
      schema.enum = distinct;
    }
  }

  return schema;
}

export const schema_infer: Tool = {
  name: "schema_infer",
  description:
    "Infer a JSON Schema (draft-2020-12-ish subset) from an array of sample " +
    "JSON values. Input: {samples: [...]} — 1 to 1000 JSON values, typically " +
    "objects representing rows/records. Output: {schema}. The schema reports " +
    "`type` (union of types seen, plus 'null' if any sample was null), " +
    "`properties`/`required` for objects (a key is required only if present " +
    "in every object sample), `items` for arrays (inferred from all elements " +
    "pooled together), and `enum` for string fields with 5 or fewer distinct " +
    "values across the samples. Use this to reverse-engineer a schema from " +
    "example payloads (API responses, log lines, DB exports) instead of " +
    "writing one by hand. Deterministic, no LLM involved.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      samples: {
        type: "array",
        minItems: 1,
        description: "Array of JSON values to infer a common schema from.",
      },
    },
    required: ["samples"],
  },
  example: {
    input: {
      samples: [
        { name: "Ada", age: 36, role: "admin", active: true },
        { name: "Bob", age: 41, role: "user", active: true },
        { name: "Cy", age: 29, role: "admin", active: false },
        { name: "Dee", age: 52, role: "user", active: true },
        { name: "Eli", age: 33, role: "admin", active: null },
        { name: "Fay", age: 47, role: "user", active: true },
      ],
    },
    output: {
      schema: {
        type: "object",
        properties: {
          name: { type: "string" },
          age: { type: "integer" },
          role: { type: "string", enum: ["admin", "user"] },
          active: { type: ["boolean", "null"] },
        },
        required: ["name", "age", "role", "active"],
      },
    },
  },
  async handler(input: { samples: unknown[] }) {
    if (!Array.isArray(input.samples) || input.samples.length === 0) {
      throw new ToolError("samples must be a non-empty array of JSON values");
    }
    if (input.samples.length > 1000) {
      throw new ToolError("samples exceeds 1000 items limit", 413);
    }
    let size: number;
    try {
      size = JSON.stringify(input.samples).length;
    } catch {
      throw new ToolError("samples must contain only JSON-serializable values");
    }
    if (size > 1_000_000) {
      throw new ToolError("samples exceeds 1MB limit", 413);
    }

    const schema = inferSchema(input.samples);
    return { schema };
  },
};
