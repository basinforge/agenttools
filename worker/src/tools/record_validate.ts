import { Tool, ToolError } from "../lib/types";

/**
 * Validate an array of records against a declarative rule set: required fields,
 * type checks, numeric ranges, string patterns, enum membership, and cross-field
 * comparisons. Pure compute, deterministic. No eval/new Function — regex
 * patterns are constructed with `new RegExp` inside try/catch.
 */

type FieldType = "string" | "number" | "boolean" | "array" | "object";

interface FieldRule {
  required?: boolean;
  type?: FieldType;
  min?: number; // numeric minimum (also usable as min length? no - numbers only)
  max?: number; // numeric maximum
  pattern?: string; // regex source, tested against string values
  enum?: unknown[];
}

interface CrossFieldRule {
  field_a: string;
  op: "lt" | "lte" | "gt" | "gte" | "eq" | "neq";
  field_b: string;
}

interface Rules {
  fields?: Record<string, FieldRule>;
  cross_field?: CrossFieldRule[];
}

interface ValidationError {
  record_index: number;
  field: string;
  rule: string;
  message: string;
}

const MAX_INPUT_BYTES = 1_000_000;

function typeOf(value: unknown): FieldType | "null" | "undefined" {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "object") return "object";
  return "undefined";
}

function compare(a: unknown, op: CrossFieldRule["op"], b: unknown): boolean | null {
  if (typeof a !== typeof b) return null;
  if (typeof a === "number" && typeof b === "number") {
    switch (op) {
      case "lt":
        return a < b;
      case "lte":
        return a <= b;
      case "gt":
        return a > b;
      case "gte":
        return a >= b;
      case "eq":
        return a === b;
      case "neq":
        return a !== b;
    }
  }
  if (op === "eq") return a === b;
  if (op === "neq") return a !== b;
  // lt/lte/gt/gte on non-numbers (e.g. strings) — allow lexicographic comparison.
  if (typeof a === "string" && typeof b === "string") {
    switch (op) {
      case "lt":
        return a < b;
      case "lte":
        return a <= b;
      case "gt":
        return a > b;
      case "gte":
        return a >= b;
    }
  }
  return null;
}

export const record_validate: Tool = {
  name: "record_validate",
  description:
    "Validate an array of records against declarative business rules and return " +
    "only the actionable errors — no schema noise. Input: {records: object[], " +
    "rules: {fields?: {<fieldName>: {required?, type?: 'string'|'number'|'boolean'" +
    "|'array'|'object', min?, max?, pattern?, enum?}}, cross_field?: [{field_a, " +
    "op: 'lt'|'lte'|'gt'|'gte'|'eq'|'neq', field_b}]}}. `min`/`max` apply to " +
    "numeric fields; `pattern` is a regex source tested against string fields " +
    "(built safely with `new RegExp`, never eval); `enum` is an allowed-value " +
    "list. cross_field rules compare two fields within the same record. Output: " +
    "{valid_count, invalid_count, errors: [{record_index, field, rule, message}]}. " +
    "Use this to batch-check structured data (CSV rows, API payloads, form " +
    "submissions) before acting on it. Deterministic, no LLM.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      records: {
        type: "array",
        items: { type: "object" },
        description: "Array of records (plain objects) to validate.",
      },
      rules: {
        type: "object",
        description:
          "{fields?: {<name>: {required?, type?, min?, max?, pattern?, enum?}}, " +
          "cross_field?: [{field_a, op, field_b}]}",
      },
    },
    required: ["records", "rules"],
  },
  example: {
    input: {
      records: [
        { name: "Ada", age: 36, email: "ada@example.com", start: 1, end: 5 },
        { name: "", age: 200, email: "not-an-email", start: 9, end: 2 },
      ],
      rules: {
        fields: {
          name: { required: true, type: "string" },
          age: { required: true, type: "number", min: 0, max: 130 },
          email: { type: "string", pattern: "^[^@]+@[^@]+\\.[^@]+$" },
        },
        cross_field: [{ field_a: "start", op: "lte", field_b: "end" }],
      },
    },
    output: {
      valid_count: 1,
      invalid_count: 1,
      errors: [
        {
          record_index: 1,
          field: "name",
          rule: "required",
          message: "field 'name' is required but is empty",
        },
        {
          record_index: 1,
          field: "age",
          rule: "max",
          message: "field 'age' must be <= 130, got 200",
        },
        {
          record_index: 1,
          field: "email",
          rule: "pattern",
          message: "field 'email' does not match pattern ^[^@]+@[^@]+\\.[^@]+$",
        },
        {
          record_index: 1,
          field: "start/end",
          rule: "cross_field:lte",
          message: "field 'start' (9) must be lte field 'end' (2)",
        },
      ],
    },
  },
  async handler(input: { records: Record<string, unknown>[]; rules: Rules }) {
    if (!Array.isArray(input.records)) {
      throw new ToolError("records must be an array");
    }
    if (JSON.stringify(input.records).length > MAX_INPUT_BYTES) {
      throw new ToolError("records payload exceeds 1MB limit", 413);
    }
    if (!input.rules || typeof input.rules !== "object") {
      throw new ToolError("rules must be an object");
    }
    const fieldRules = input.rules.fields ?? {};
    const crossFieldRules = input.rules.cross_field ?? [];

    if (typeof fieldRules !== "object" || Array.isArray(fieldRules)) {
      throw new ToolError("rules.fields must be an object mapping field name -> rule");
    }
    if (!Array.isArray(crossFieldRules)) {
      throw new ToolError("rules.cross_field must be an array");
    }

    // Pre-compile regex patterns, failing fast with an actionable message.
    const compiledPatterns = new Map<string, RegExp>();
    for (const [field, rule] of Object.entries(fieldRules)) {
      if (rule && typeof rule.pattern === "string") {
        try {
          compiledPatterns.set(field, new RegExp(rule.pattern));
        } catch (e) {
          throw new ToolError(
            `rules.fields.${field}.pattern is not a valid regular expression: ${(e as Error).message}`
          );
        }
      }
    }

    for (const [i, cf] of crossFieldRules.entries()) {
      if (
        !cf ||
        typeof cf.field_a !== "string" ||
        typeof cf.field_b !== "string" ||
        !["lt", "lte", "gt", "gte", "eq", "neq"].includes(cf.op)
      ) {
        throw new ToolError(
          `rules.cross_field[${i}] must be {field_a: string, op: 'lt'|'lte'|'gt'|'gte'|'eq'|'neq', field_b: string}`
        );
      }
    }

    const errors: ValidationError[] = [];

    input.records.forEach((record, index) => {
      if (record === null || typeof record !== "object" || Array.isArray(record)) {
        errors.push({
          record_index: index,
          field: "",
          rule: "record_type",
          message: `record at index ${index} must be an object`,
        });
        return;
      }
      let recordHadError = false;

      for (const [field, rule] of Object.entries(fieldRules)) {
        const value = (record as Record<string, unknown>)[field];
        const present = value !== undefined && value !== null && !(typeof value === "string" && value === "");

        if (rule.required && !present) {
          errors.push({
            record_index: index,
            field,
            rule: "required",
            message: `field '${field}' is required but is empty`,
          });
          recordHadError = true;
          continue; // skip further checks on an absent field
        }
        if (!present) continue; // optional and absent: nothing else to check

        if (rule.type) {
          const actual = typeOf(value);
          if (actual !== rule.type) {
            errors.push({
              record_index: index,
              field,
              rule: "type",
              message: `field '${field}' must be of type ${rule.type}, got ${actual}`,
            });
            recordHadError = true;
            continue; // type mismatch makes further checks meaningless
          }
        }

        if (typeof rule.min === "number" && typeof value === "number" && value < rule.min) {
          errors.push({
            record_index: index,
            field,
            rule: "min",
            message: `field '${field}' must be >= ${rule.min}, got ${value}`,
          });
          recordHadError = true;
        }
        if (typeof rule.max === "number" && typeof value === "number" && value > rule.max) {
          errors.push({
            record_index: index,
            field,
            rule: "max",
            message: `field '${field}' must be <= ${rule.max}, got ${value}`,
          });
          recordHadError = true;
        }

        if (compiledPatterns.has(field) && typeof value === "string") {
          const re = compiledPatterns.get(field)!;
          if (!re.test(value)) {
            errors.push({
              record_index: index,
              field,
              rule: "pattern",
              message: `field '${field}' does not match pattern ${rule.pattern}`,
            });
            recordHadError = true;
          }
        }

        if (Array.isArray(rule.enum) && !rule.enum.some((v) => JSON.stringify(v) === JSON.stringify(value))) {
          errors.push({
            record_index: index,
            field,
            rule: "enum",
            message: `field '${field}' must be one of ${JSON.stringify(rule.enum)}, got ${JSON.stringify(value)}`,
          });
          recordHadError = true;
        }
      }

      for (const cf of crossFieldRules) {
        const a = (record as Record<string, unknown>)[cf.field_a];
        const b = (record as Record<string, unknown>)[cf.field_b];
        if (a === undefined || b === undefined) continue; // can't compare missing fields
        const result = compare(a, cf.op, b);
        if (result === null) {
          errors.push({
            record_index: index,
            field: `${cf.field_a}/${cf.field_b}`,
            rule: `cross_field:${cf.op}`,
            message: `fields '${cf.field_a}' and '${cf.field_b}' are not comparable types for op '${cf.op}'`,
          });
          recordHadError = true;
        } else if (!result) {
          errors.push({
            record_index: index,
            field: `${cf.field_a}/${cf.field_b}`,
            rule: `cross_field:${cf.op}`,
            message: `field '${cf.field_a}' (${JSON.stringify(a)}) must be ${cf.op} field '${cf.field_b}' (${JSON.stringify(b)})`,
          });
          recordHadError = true;
        }
      }

      if (recordHadError) {
        // marker not needed; counted via errors grouping below
      }
    });

    const invalidIndices = new Set(errors.map((e) => e.record_index));
    const invalid_count = invalidIndices.size;
    const valid_count = input.records.length - invalid_count;

    return { valid_count, invalid_count, errors };
  },
};
