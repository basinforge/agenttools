import { Validator } from "@cfworker/json-schema";
import { jsonrepair } from "jsonrepair";
import { Tool, ToolError } from "../lib/types";

/**
 * Tool #1 — the template every other tool is cloned from.
 * Deterministic, pure compute, zero external calls.
 */
export const json_validate_repair: Tool = {
  name: "json_validate_repair",
  description:
    "Validate a JSON string against a JSON Schema, deterministically repairing " +
    "malformed JSON first (trailing commas, unquoted keys, single quotes, truncated " +
    "output, Python literals). Input: {json_string, schema?}. Output: {valid, " +
    "repaired, data, errors[]} where each error has instanceLocation, keyword, and " +
    "an error message. Use this instead of re-prompting an LLM when a tool call or model " +
    "response returns almost-valid JSON. No LLM involved; same input always gives " +
    "the same output.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      json_string: {
        type: "string",
        description: "The (possibly malformed) JSON text to parse and repair.",
      },
      schema: {
        type: "object",
        description:
          "Optional JSON Schema (draft-07/2020-12) to validate the parsed value against.",
      },
    },
    required: ["json_string"],
  },
  example: {
    input: {
      json_string: "{name: 'Ada', age: 36,}",
      schema: {
        type: "object",
        properties: { name: { type: "string" }, age: { type: "number" } },
        required: ["name", "age"],
      },
    },
    output: {
      valid: true,
      repaired: true,
      data: { name: "Ada", age: 36 },
      errors: [],
    },
  },
  async handler(input: { json_string: string; schema?: object }) {
    if (typeof input.json_string !== "string" || input.json_string.length === 0) {
      throw new ToolError("json_string must be a non-empty string");
    }
    if (input.json_string.length > 1_000_000) {
      throw new ToolError("json_string exceeds 1MB limit", 413);
    }

    let data: unknown;
    let repaired = false;
    try {
      data = JSON.parse(input.json_string);
    } catch {
      try {
        data = JSON.parse(jsonrepair(input.json_string));
      } catch {
        throw new ToolError("input is not JSON and could not be repaired", 422);
      }
      repaired = true;
    }

    let valid = true;
    let errors: unknown[] = [];
    if (input.schema) {
      let result;
      try {
        const validator = new Validator(input.schema as any, "2020-12", false);
        result = validator.validate(data);
      } catch (e) {
        throw new ToolError(`schema is not a valid JSON Schema: ${(e as Error).message}`);
      }
      valid = result.valid;
      // errors: [{instanceLocation, keyword, keywordLocation, error}]
      errors = result.errors;
    }

    return { valid, repaired, data, errors };
  },
};
