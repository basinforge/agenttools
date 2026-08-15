import { Tool, ToolError } from "../lib/types";

/**
 * Are two texts SUBSTANTIVELY different after normalization? Hand-rolled line
 * diff (LCS-based), no dependency. Pure compute, deterministic.
 */

const MAX_INPUT_BYTES = 1_000_000;
const MAX_SUMMARY_PAIRS = 20;

interface Options {
  ignore_case?: boolean;
  ignore_blank_lines?: boolean;
  max_summary_lines?: number;
}

function normalizeLine(line: string, opts: Options): string {
  // Collapse runs of whitespace to a single space and trim ends.
  let out = line.replace(/\s+/g, " ").trim();
  if (opts.ignore_case) out = out.toLowerCase();
  return out;
}

function splitLines(text: string): string[] {
  // Normalize line endings (CRLF/CR -> LF) before splitting.
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
}

/** Longest Common Subsequence based line diff. Returns an array of ops. */
function diffLines(
  a: string[],
  b: string[]
): Array<{ type: "equal" | "add" | "remove"; line: string }> {
  const n = a.length;
  const m = b.length;
  // dp[i][j] = length of LCS of a[i..], b[j..]
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }
  const ops: Array<{ type: "equal" | "add" | "remove"; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: "equal", line: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "remove", line: a[i] });
      i++;
    } else {
      ops.push({ type: "add", line: b[j] });
      j++;
    }
  }
  while (i < n) {
    ops.push({ type: "remove", line: a[i] });
    i++;
  }
  while (j < m) {
    ops.push({ type: "add", line: b[j] });
    j++;
  }
  return ops;
}

export const file_material_diff: Tool = {
  name: "file_material_diff",
  description:
    "Determine whether two texts are SUBSTANTIVELY different, ignoring cosmetic " +
    "formatting noise. Normalizes both texts before comparing: collapses runs of " +
    "whitespace to a single space, trims line ends, normalizes CRLF/CR to LF, and " +
    "(optionally) lowercases and/or drops blank lines. Input: {text_a, text_b, " +
    "options?: {ignore_case?, ignore_blank_lines?, max_summary_lines?}}. Output: " +
    "{materially_different (boolean), identical_after_normalization (boolean), " +
    "added_lines (count), removed_lines (count), change_summary: [{line_number_a, " +
    "line_number_b, type: 'add'|'remove', text}]} listing up to max_summary_lines " +
    "(default 20) changed line entries. Uses a hand-rolled LCS line diff, no " +
    "dependency. Use this instead of a raw string-equality check when you only " +
    "care about real content changes, not whitespace/formatting churn. " +
    "Deterministic, no LLM.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      text_a: { type: "string", description: "First text to compare." },
      text_b: { type: "string", description: "Second text to compare." },
      options: {
        type: "object",
        properties: {
          ignore_case: { type: "boolean", description: "Case-insensitive comparison. Default false." },
          ignore_blank_lines: { type: "boolean", description: "Drop blank lines before comparing. Default false." },
          max_summary_lines: {
            type: "number",
            description: "Max changed line pairs to include in change_summary. Default 20.",
          },
        },
      },
    },
    required: ["text_a", "text_b"],
  },
  example: {
    input: {
      text_a: "Hello   world\nThis is line two.\nUnchanged line.",
      text_b: "Hello world\nThis is a different line two.\nUnchanged line.",
    },
    output: {
      materially_different: true,
      identical_after_normalization: false,
      added_lines: 1,
      removed_lines: 1,
      change_summary: [
        { line_number_a: 2, line_number_b: null, type: "remove", text: "This is line two." },
        { line_number_a: null, line_number_b: 2, type: "add", text: "This is a different line two." },
      ],
    },
  },
  async handler(input: { text_a: string; text_b: string; options?: Options }) {
    if (typeof input.text_a !== "string" || typeof input.text_b !== "string") {
      throw new ToolError("text_a and text_b must both be strings");
    }
    if (input.text_a.length > MAX_INPUT_BYTES || input.text_b.length > MAX_INPUT_BYTES) {
      throw new ToolError("text_a/text_b exceeds 1MB limit", 413);
    }
    const opts = input.options ?? {};
    const maxSummary =
      typeof opts.max_summary_lines === "number" && opts.max_summary_lines > 0
        ? Math.floor(opts.max_summary_lines)
        : MAX_SUMMARY_PAIRS;

    let linesA = splitLines(input.text_a).map((l) => normalizeLine(l, opts));
    let linesB = splitLines(input.text_b).map((l) => normalizeLine(l, opts));

    if (opts.ignore_blank_lines) {
      linesA = linesA.filter((l) => l.length > 0);
      linesB = linesB.filter((l) => l.length > 0);
    }

    const identical_after_normalization =
      linesA.length === linesB.length && linesA.every((l, idx) => l === linesB[idx]);

    const ops = diffLines(linesA, linesB);

    let added_lines = 0;
    let removed_lines = 0;
    const change_summary: Array<{
      line_number_a: number | null;
      line_number_b: number | null;
      type: "add" | "remove";
      text: string;
    }> = [];

    let idxA = 0; // 1-based line number tracking
    let idxB = 0;
    for (const op of ops) {
      if (op.type === "equal") {
        idxA++;
        idxB++;
        continue;
      }
      if (op.type === "remove") {
        idxA++;
        removed_lines++;
        if (change_summary.length < maxSummary) {
          change_summary.push({
            line_number_a: idxA,
            line_number_b: null,
            type: "remove",
            text: op.line,
          });
        }
      } else {
        idxB++;
        added_lines++;
        if (change_summary.length < maxSummary) {
          change_summary.push({
            line_number_a: null,
            line_number_b: idxB,
            type: "add",
            text: op.line,
          });
        }
      }
    }

    return {
      materially_different: !identical_after_normalization,
      identical_after_normalization,
      added_lines,
      removed_lines,
      change_summary,
    };
  },
};
