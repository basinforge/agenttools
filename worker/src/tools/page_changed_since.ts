import { Tool, ToolError, Env } from "../lib/types";
import { guardedFetch } from "../lib/fetch_guard";

/**
 * page_changed_since — normalized-content hashing to detect page changes.
 * Deterministic hashing/normalization; only `checked_at` is a documented
 * timestamp-in-metadata exception (stateful mode only).
 */

const MAX_INPUT_BYTES = 1_000_000;

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      try {
        return String.fromCodePoint(parseInt(n, 10));
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n) => {
      try {
        return String.fromCodePoint(parseInt(n, 16));
      } catch {
        return "";
      }
    });
}

/** Strip <script>/<style>/comments/tags, decode entities, collapse whitespace. */
export function normalizeHtmlToText(html: string): string {
  let s = html;
  s = s.replace(/<script[\s\S]*?<\/script>/gi, " ");
  s = s.replace(/<style[\s\S]*?<\/style>/gi, " ");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  s = s.replace(/\s+/g, " ").trim();
  return s;
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface PageStateRow {
  hash: string;
  checked_at: string;
}

export const page_changed_since: Tool = {
  name: "page_changed_since",
  description:
    "Detect whether a web page's textual content has changed. Strips scripts/styles/" +
    "tags, collapses whitespace, and SHA-256-hashes the normalized text. Input: " +
    "{url or html, previous_hash?, state_key?}. Provide exactly one of `url` (fetched " +
    "via guarded HTTP GET) or `html` (raw HTML, for testing/pre-fetched pages). Output: " +
    "{content_hash, changed (previous_hash !== content_hash, or null if previous_hash " +
    "omitted), normalized_length}. STATEFUL MODE: pass `state_key` (any string YOU " +
    "choose to namespace repeated checks of the same url — e.g. a project id; this tool " +
    "has no notion of caller identity) together with `url`, and the last hash for " +
    "(state_key, url) is stored in D1; the response adds {changed_since_last_check, " +
    "last_checked_at (ISO timestamp, documented metadata exception)}. Deterministic " +
    "hashing, no LLM.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "Page URL to fetch (http/https only)." },
      html: {
        type: "string",
        description: "Raw HTML to hash instead of fetching a URL. Provide exactly one of url/html.",
      },
      previous_hash: {
        type: "string",
        description: "A content_hash from a prior call, to compare against.",
      },
      state_key: {
        type: "string",
        description:
          "Caller-chosen namespace key for stateful tracking. Requires `url` (not `html`). " +
          "The tool stores the last hash seen for (state_key, url) in D1 and reports whether " +
          "it changed since that stored check.",
      },
    },
    required: [],
  },
  example: {
    input: { html: "<html><body><p>Hello, world!</p></body></html>", previous_hash: "not-a-real-hash" },
    output: {
      content_hash: "315f5bdb76d078c43b8ac0064e4a0164612b1fce77c869345bfc94c75894edd3",
      changed: true,
      normalized_length: 13,
    },
  },
  async handler(
    input: { url?: string; html?: string; previous_hash?: string; state_key?: string },
    env: Env
  ) {
    if (!input.url && !input.html) {
      throw new ToolError("provide exactly one of url or html");
    }
    if (input.url && input.html) {
      throw new ToolError("provide exactly one of url or html, not both");
    }
    if ((input.html?.length ?? 0) > MAX_INPUT_BYTES) {
      throw new ToolError("html exceeds 1MB limit", 413);
    }
    if (input.state_key !== undefined && typeof input.state_key !== "string") {
      throw new ToolError("state_key must be a string");
    }
    if (input.state_key && !input.url) {
      throw new ToolError("state_key requires 'url' (stateful mode keys on the fetched URL, not inline html)");
    }

    let html: string;
    if (input.html !== undefined) {
      html = input.html;
    } else {
      const res = await guardedFetch(input.url as string);
      html = res.text;
    }

    const normalized = normalizeHtmlToText(html);
    const content_hash = await sha256Hex(normalized);
    const changed =
      typeof input.previous_hash === "string" && input.previous_hash.length > 0
        ? input.previous_hash.toLowerCase() !== content_hash
        : null;

    const result: Record<string, unknown> = {
      content_hash,
      changed,
      normalized_length: normalized.length,
    };

    if (input.state_key) {
      if (!env?.DB) {
        throw new ToolError("stateful mode unavailable: D1 binding not configured", 500);
      }
      const row = await env.DB
        .prepare("SELECT hash, checked_at FROM page_state WHERE caller = ? AND url = ?")
        .bind(input.state_key, input.url)
        .first<PageStateRow>();

      const now = new Date().toISOString();
      await env.DB
        .prepare(
          "INSERT INTO page_state (caller, url, hash, checked_at) VALUES (?, ?, ?, ?) " +
            "ON CONFLICT(caller, url) DO UPDATE SET hash = excluded.hash, checked_at = excluded.checked_at"
        )
        .bind(input.state_key, input.url, content_hash, now)
        .run();

      result.changed_since_last_check = row ? row.hash !== content_hash : null;
      result.last_checked_at = row ? row.checked_at : null;
    }

    return result;
  },
};
