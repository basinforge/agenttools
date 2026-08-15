import { Tool, ToolError } from "../lib/types";

/**
 * Pure-compute numeric constraint checker. Validates a single value against a
 * spec (min/max, integer, multiple-of, allow/deny lists) and reports exactly
 * which constraints failed.
 */

interface Spec {
  min?: number;
  min_exclusive?: boolean;
  max?: number;
  max_exclusive?: boolean;
  integer_only?: boolean;
  multiple_of?: number;
  allowed_values?: number[];
  forbidden_values?: number[];
}

interface Violation {
  constraint: string;
  expected: unknown;
  actual: unknown;
}

export const number_range_check: Tool = {
  name: "number_range_check",
  description:
    "Validate a single numeric value against a range/constraint spec before an agent acts " +
    "on it (e.g. a number an LLM extracted from text, computed, or received from an " +
    "upstream tool). Input: {value: number, spec: {min?, min_exclusive?, max?, " +
    "max_exclusive?, integer_only?, multiple_of?, allowed_values?, forbidden_values?}}. " +
    "Output: {pass: boolean, violations: [{constraint, expected, actual}]} listing every " +
    "failed constraint (not just the first). Use this to catch out-of-range quantities, " +
    "prices, ages, percentages, or IDs before they're written to a database, sent in an " +
    "API call, or used in a financial calculation. Pure compute, deterministic, no LLM.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      value: { type: "number", description: "The numeric value to validate." },
      spec: {
        type: "object",
        description: "Constraint spec.",
        properties: {
          min: { type: "number", description: "Minimum allowed value (inclusive by default)." },
          min_exclusive: { type: "boolean", description: "If true, value must be strictly greater than min." },
          max: { type: "number", description: "Maximum allowed value (inclusive by default)." },
          max_exclusive: { type: "boolean", description: "If true, value must be strictly less than max." },
          integer_only: { type: "boolean", description: "If true, value must be an integer." },
          multiple_of: { type: "number", description: "value must be an exact multiple of this number." },
          allowed_values: { type: "array", items: { type: "number" }, description: "value must be one of these." },
          forbidden_values: { type: "array", items: { type: "number" }, description: "value must NOT be one of these." },
        },
      },
    },
    required: ["value", "spec"],
  },
  example: {
    input: { value: 150, spec: { min: 0, max: 100 } },
    output: {
      pass: false,
      violations: [{ constraint: "max", expected: "<= 100", actual: 150 }],
    },
  },
  async handler(input: { value: number; spec: Spec }) {
    const bodyStr = JSON.stringify(input ?? {});
    if (bodyStr.length > 1_000_000) {
      throw new ToolError("input exceeds 1MB limit", 413);
    }
    if (typeof input.value !== "number" || !Number.isFinite(input.value)) {
      throw new ToolError("value must be a finite number", 422);
    }
    if (typeof input.spec !== "object" || input.spec === null) {
      throw new ToolError("spec must be an object", 422);
    }
    const spec = input.spec;
    const value = input.value;
    const violations: Violation[] = [];

    if (spec.min !== undefined) {
      if (typeof spec.min !== "number") throw new ToolError("spec.min must be a number", 422);
      const ok = spec.min_exclusive ? value > spec.min : value >= spec.min;
      if (!ok) {
        violations.push({
          constraint: "min",
          expected: `${spec.min_exclusive ? ">" : ">="} ${spec.min}`,
          actual: value,
        });
      }
    }
    if (spec.max !== undefined) {
      if (typeof spec.max !== "number") throw new ToolError("spec.max must be a number", 422);
      const ok = spec.max_exclusive ? value < spec.max : value <= spec.max;
      if (!ok) {
        violations.push({
          constraint: "max",
          expected: `${spec.max_exclusive ? "<" : "<="} ${spec.max}`,
          actual: value,
        });
      }
    }
    if (spec.integer_only) {
      if (!Number.isInteger(value)) {
        violations.push({ constraint: "integer_only", expected: "integer", actual: value });
      }
    }
    if (spec.multiple_of !== undefined) {
      if (typeof spec.multiple_of !== "number" || spec.multiple_of === 0) {
        throw new ToolError("spec.multiple_of must be a non-zero number", 422);
      }
      const ratio = value / spec.multiple_of;
      // Tolerate float rounding error.
      if (Math.abs(ratio - Math.round(ratio)) > 1e-9) {
        violations.push({
          constraint: "multiple_of",
          expected: `multiple of ${spec.multiple_of}`,
          actual: value,
        });
      }
    }
    if (spec.allowed_values !== undefined) {
      if (!Array.isArray(spec.allowed_values)) throw new ToolError("spec.allowed_values must be an array", 422);
      if (!spec.allowed_values.includes(value)) {
        violations.push({
          constraint: "allowed_values",
          expected: spec.allowed_values,
          actual: value,
        });
      }
    }
    if (spec.forbidden_values !== undefined) {
      if (!Array.isArray(spec.forbidden_values)) throw new ToolError("spec.forbidden_values must be an array", 422);
      if (spec.forbidden_values.includes(value)) {
        violations.push({
          constraint: "forbidden_values",
          expected: `not in ${JSON.stringify(spec.forbidden_values)}`,
          actual: value,
        });
      }
    }

    return { pass: violations.length === 0, violations };
  },
};
