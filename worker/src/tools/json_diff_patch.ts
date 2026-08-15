import { Tool, ToolError } from "../lib/types";

/**
 * Tool #2 — RFC-6902 JSON Patch diff, hand-rolled (no dependency).
 * fast-json-patch's `compare()` is pure JS and would likely run fine on
 * Workers, but pulling in a dependency for ~40 lines of tree-walk logic
 * isn't worth the supply-chain surface. See HYPOTHESES/json_diff_patch.md.
 *
 * Only add/remove/replace ops are emitted (no move/copy/test) — documented
 * in the description. Arrays are diffed positionally (index by index, then
 * trailing add/remove); this does not detect reordering as a move.
 */

type PatchOp =
  | { op: "add"; path: string; value: unknown }
  | { op: "remove"; path: string }
  | { op: "replace"; path: string; value: unknown };

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a !== "object" || typeof b !== "object") return false;
  const aIsArr = Array.isArray(a);
  const bIsArr = Array.isArray(b);
  if (aIsArr !== bIsArr) return false;
  if (aIsArr) {
    const aa = a as unknown[];
    const bb = b as unknown[];
    if (aa.length !== bb.length) return false;
    return aa.every((v, i) => deepEqual(v, bb[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  const bk = Object.keys(bo);
  if (ak.length !== bk.length) return false;
  return ak.every(
    (k) => Object.prototype.hasOwnProperty.call(bo, k) && deepEqual(ao[k], bo[k])
  );
}

function escapePointer(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function diff(a: unknown, b: unknown, path: string, ops: PatchOp[]): void {
  if (deepEqual(a, b)) return;

  const aIsArr = Array.isArray(a);
  const bIsArr = Array.isArray(b);
  const aIsObj = a !== null && typeof a === "object" && !aIsArr;
  const bIsObj = b !== null && typeof b === "object" && !bIsArr;

  if (aIsArr && bIsArr) {
    const aa = a as unknown[];
    const bb = b as unknown[];
    const minLen = Math.min(aa.length, bb.length);
    for (let i = 0; i < minLen; i++) diff(aa[i], bb[i], `${path}/${i}`, ops);
    if (bb.length > aa.length) {
      for (let i = aa.length; i < bb.length; i++) {
        ops.push({ op: "add", path: `${path}/${i}`, value: bb[i] });
      }
    } else if (aa.length > bb.length) {
      // remove from the end first so earlier indices stay valid when the
      // patch is applied sequentially
      for (let i = aa.length - 1; i >= bb.length; i--) {
        ops.push({ op: "remove", path: `${path}/${i}` });
      }
    }
    return;
  }

  if (aIsObj && bIsObj) {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    for (const k of Object.keys(ao)) {
      if (!Object.prototype.hasOwnProperty.call(bo, k)) {
        ops.push({ op: "remove", path: `${path}/${escapePointer(k)}` });
      }
    }
    for (const k of Object.keys(bo)) {
      if (!Object.prototype.hasOwnProperty.call(ao, k)) {
        ops.push({ op: "add", path: `${path}/${escapePointer(k)}`, value: bo[k] });
      } else {
        diff(ao[k], bo[k], `${path}/${escapePointer(k)}`, ops);
      }
    }
    return;
  }

  ops.push({ op: "replace", path, value: b });
}

export const json_diff_patch: Tool = {
  name: "json_diff_patch",
  description:
    "Compute an RFC-6902 JSON Patch (array of add/remove/replace operations) " +
    "that transforms doc_a into doc_b. Input: {doc_a, doc_b} — any two JSON " +
    "values (object, array, or scalar). Output: {patch: [{op, path, value?}]}. " +
    "Arrays are diffed by index (element-wise compare, then trailing " +
    "add/remove for length differences) — reordering is not detected as a " +
    "move, it shows up as replace/add/remove. Only add, remove, and replace " +
    "ops are emitted (no move, copy, or test). Use this to see exactly what " +
    "changed between two JSON documents, or to build a patch you can apply " +
    "elsewhere. Deterministic, no LLM involved.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      doc_a: { description: "The starting JSON document (any JSON value)." },
      doc_b: { description: "The target JSON document (any JSON value)." },
    },
    required: ["doc_a", "doc_b"],
  },
  example: {
    input: {
      doc_a: { a: 1, b: [1, 2, 3] },
      doc_b: { a: 1, b: [1, 2, 4], c: true },
    },
    output: {
      patch: [
        { op: "replace", path: "/b/2", value: 4 },
        { op: "add", path: "/c", value: true },
      ],
    },
  },
  async handler(input: { doc_a: unknown; doc_b: unknown }) {
    if (!("doc_a" in (input as object)) || !("doc_b" in (input as object))) {
      throw new ToolError("both doc_a and doc_b are required");
    }
    let size: number;
    try {
      size = JSON.stringify(input).length;
    } catch {
      throw new ToolError("doc_a and doc_b must be JSON-serializable values");
    }
    if (size > 1_000_000) {
      throw new ToolError("combined size of doc_a and doc_b exceeds 1MB limit", 413);
    }

    const ops: PatchOp[] = [];
    diff(input.doc_a, input.doc_b, "", ops);
    return { patch: ops };
  },
};
