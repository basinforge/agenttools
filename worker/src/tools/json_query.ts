import { Tool, ToolError } from "../lib/types";

/**
 * Tool #3 — JSONPath-subset query, hand-rolled (no dependency).
 * Supports: root `$`, dot keys (`.foo`), bracket keys (`['foo']`/`["foo"]`),
 * wildcard (`.*` or `[*]`), integer index incl. negative (`[0]`, `[-1]`),
 * and array slices (`[1:3]`, `[:2]`, `[1:]`). NOT supported: recursive
 * descent (`..`), filter expressions (`[?(...)]`), script expressions —
 * all rejected with an explicit ToolError rather than silently ignored.
 */

type Segment =
  | { type: "key"; key: string }
  | { type: "wildcard" }
  | { type: "index"; index: number }
  | { type: "slice"; start: number | null; end: number | null };

function parsePath(path: string): Segment[] {
  if (typeof path !== "string" || path.length === 0) {
    throw new ToolError("path must be a non-empty string starting with '$'");
  }
  if (path[0] !== "$") {
    throw new ToolError("path must start with '$' (the root)");
  }
  const n = path.length;
  let i = 1;
  const segments: Segment[] = [];

  while (i < n) {
    const c = path[i];
    if (c === ".") {
      if (path[i + 1] === ".") {
        throw new ToolError(
          "recursive descent ('..') is not supported; use explicit dot paths, " +
            "wildcards ([*]), indices ([n]), or slices ([n:m])"
        );
      }
      i++;
      const start = i;
      while (i < n && path[i] !== "." && path[i] !== "[") i++;
      const key = path.slice(start, i);
      if (key.length === 0) {
        throw new ToolError(`empty key segment at position ${start} in path '${path}'`);
      }
      segments.push(key === "*" ? { type: "wildcard" } : { type: "key", key });
      continue;
    }
    if (c === "[") {
      const close = path.indexOf("]", i);
      if (close === -1) {
        throw new ToolError(`unterminated '[' at position ${i} in path '${path}'`);
      }
      const content = path.slice(i + 1, close);
      i = close + 1;
      if (content === "*") {
        segments.push({ type: "wildcard" });
      } else if (/^-?\d+$/.test(content)) {
        segments.push({ type: "index", index: parseInt(content, 10) });
      } else {
        const quoted = content.match(/^(['"])(.*)\1$/);
        if (quoted) {
          segments.push({ type: "key", key: quoted[2] });
        } else if (/^-?\d*:-?\d*$/.test(content)) {
          const [s, e] = content.split(":");
          segments.push({
            type: "slice",
            start: s === "" ? null : parseInt(s, 10),
            end: e === "" ? null : parseInt(e, 10),
          });
        } else {
          throw new ToolError(
            `unsupported path segment '[${content}]'; supported forms: [*], [n], ` +
              `[n:m], ['key']`
          );
        }
      }
      continue;
    }
    throw new ToolError(`unexpected character '${c}' at position ${i} in path '${path}'`);
  }

  return segments;
}

function evaluate(root: unknown, segments: Segment[]): unknown[] {
  let current: unknown[] = [root];
  for (const seg of segments) {
    const next: unknown[] = [];
    for (const node of current) {
      if (seg.type === "key") {
        if (
          node !== null &&
          typeof node === "object" &&
          !Array.isArray(node) &&
          Object.prototype.hasOwnProperty.call(node, seg.key)
        ) {
          next.push((node as Record<string, unknown>)[seg.key]);
        }
      } else if (seg.type === "wildcard") {
        if (Array.isArray(node)) next.push(...node);
        else if (node !== null && typeof node === "object") {
          next.push(...Object.values(node as Record<string, unknown>));
        }
      } else if (seg.type === "index") {
        if (Array.isArray(node)) {
          const idx = seg.index < 0 ? node.length + seg.index : seg.index;
          if (idx >= 0 && idx < node.length) next.push(node[idx]);
        }
      } else if (seg.type === "slice") {
        if (Array.isArray(node)) {
          next.push(...node.slice(seg.start ?? undefined, seg.end ?? undefined));
        }
      }
    }
    current = next;
  }
  return current;
}

export const json_query: Tool = {
  name: "json_query",
  description:
    "Query a JSON payload with a JSONPath subset and return the matching " +
    "subset. Input: {json, path}. `json` is any JSON value; `path` starts " +
    "with '$' and supports dot keys ($.a.b), bracket keys ($['a']), wildcard " +
    "(.* or [*]), integer array index incl. negative ($.a[-1]), and array " +
    "slices ($.a[1:3], $.a[:2], $.a[1:]). NOT supported: recursive descent " +
    "(..) or filter expressions ([?(...)]) — these throw an error naming the " +
    "unsupported syntax rather than returning wrong results. Output: " +
    "{matches: [...], count}, where matches is every value the path resolved " +
    "to (order preserved, may be empty). Use this to pull a subset out of a " +
    "large JSON payload without writing traversal code. Deterministic, no LLM.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      json: { description: "The JSON value to query (object, array, or scalar)." },
      path: {
        type: "string",
        description:
          "JSONPath-subset expression, e.g. \"$.store.book[*].title\" or \"$.items[0:2]\".",
      },
    },
    required: ["json", "path"],
  },
  example: {
    input: {
      json: {
        store: {
          book: [
            { title: "A", price: 10 },
            { title: "B", price: 20 },
          ],
        },
      },
      path: "$.store.book[*].title",
    },
    output: {
      matches: ["A", "B"],
      count: 2,
    },
  },
  async handler(input: { json: unknown; path: string }) {
    if (!("json" in (input as object))) {
      throw new ToolError("json field is required");
    }
    let size: number;
    try {
      size = JSON.stringify(input.json).length;
    } catch {
      throw new ToolError("json must be a JSON-serializable value");
    }
    if (size > 1_000_000) {
      throw new ToolError("json exceeds 1MB limit", 413);
    }

    const segments = parsePath(input.path);
    const matches = evaluate(input.json, segments);
    return { matches, count: matches.length };
  },
};
