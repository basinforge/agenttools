import { Tool, ToolError, Env } from "../lib/types";
import { guardedFetch } from "../lib/fetch_guard";

/**
 * canonical_url_resolve — follow redirects, read rel=canonical / og:url, and
 * produce a normalized URL form. The normalization function is pure and
 * exported for network-free unit testing.
 */

const MAX_HOPS = 5;
const TRACKING_PARAM_PREFIXES = ["utm_"];
const TRACKING_PARAM_NAMES = new Set(["fbclid", "gclid"]);

/**
 * Normalize a URL: lowercase host, strip default ports (80/443), strip
 * utm_* / fbclid / gclid query params, strip the fragment, and sort the
 * remaining query params by key then value. Pure, no network.
 */
export function normalizeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ToolError(`not a valid URL: ${raw}`);
  }

  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === "http:" && url.port === "80") || (url.protocol === "https:" && url.port === "443")) {
    url.port = "";
  }

  const kept: [string, string][] = [];
  for (const [k, v] of new URLSearchParams(url.search).entries()) {
    const lower = k.toLowerCase();
    if (TRACKING_PARAM_PREFIXES.some((p) => lower.startsWith(p))) continue;
    if (TRACKING_PARAM_NAMES.has(lower)) continue;
    kept.push([k, v]);
  }
  kept.sort(([ak, av], [bk, bv]) => (ak === bk ? (av < bv ? -1 : av > bv ? 1 : 0) : ak < bk ? -1 : 1));

  const newParams = new URLSearchParams();
  for (const [k, v] of kept) newParams.append(k, v);
  const qs = newParams.toString();
  url.search = qs ? `?${qs}` : "";
  url.hash = "";

  return url.toString();
}

function extractLinkHref(html: string, relName: string): string | null {
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    const relMatch = tag.match(/\brel\s*=\s*["']([^"']+)["']/i);
    if (relMatch && relMatch[1].toLowerCase() === relName) {
      const hrefMatch = tag.match(/\bhref\s*=\s*["']([^"']*)["']/i);
      if (hrefMatch) return hrefMatch[1];
    }
  }
  return null;
}

function extractMetaContent(html: string, propName: string): string | null {
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const propMatch = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i);
    if (propMatch && propMatch[1].toLowerCase() === propName) {
      const contentMatch = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i);
      if (contentMatch) return contentMatch[1];
    }
  }
  return null;
}

export const canonical_url_resolve: Tool = {
  name: "canonical_url_resolve",
  description:
    "Resolve a URL to its final destination and canonical form. Input: {url, html?}. " +
    "By default it fetches `url` (guarded HTTP GET, http/https only, private hosts " +
    "blocked) and follows up to 5 redirect hops manually, recording each hop. Pass " +
    "`html` to skip the network fetch and analyze that HTML directly instead (useful " +
    "for testing or pre-fetched pages) — in that mode redirect_chain is always empty " +
    "and final_url equals url. Output: {final_url, redirect_chain (URLs visited before " +
    "the final one), rel_canonical (absolute URL from <link rel=canonical>, or null), " +
    "og_url (from <meta property=og:url>, or null), normalized_url (lowercase host, " +
    "default ports stripped, utm_*/fbclid/gclid params stripped, fragment stripped, " +
    "remaining query params sorted)}. Deterministic given fixed server responses; " +
    "no LLM.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "URL to resolve (http/https only)." },
      html: {
        type: "string",
        description: "Optional raw HTML to analyze instead of fetching url. Skips redirects.",
      },
    },
    required: ["url"],
  },
  example: {
    input: {
      url: "https://example.com/article?utm_source=newsletter&b=2&a=1",
      html:
        '<html><head><link rel="canonical" href="https://example.com/article"/>' +
        '<meta property="og:url" content="https://example.com/article"/></head><body></body></html>',
    },
    output: {
      final_url: "https://example.com/article?utm_source=newsletter&b=2&a=1",
      redirect_chain: [],
      rel_canonical: "https://example.com/article",
      og_url: "https://example.com/article",
      normalized_url: "https://example.com/article?a=1&b=2",
    },
  },
  async handler(input: { url: string; html?: string }, _env: Env) {
    if (typeof input.url !== "string" || input.url.length === 0) {
      throw new ToolError("url must be a non-empty string");
    }
    if ((input.html?.length ?? 0) > 1_000_000) {
      throw new ToolError("html exceeds 1MB limit", 413);
    }

    let final_url: string;
    let redirect_chain: string[] = [];
    let html: string;

    if (input.html !== undefined) {
      // Offline mode: validate the URL shape but do not fetch anything.
      normalizeUrl(input.url); // throws if url is malformed
      final_url = input.url;
      html = input.html;
    } else {
      let current = input.url;
      let res = await guardedFetch(current, { redirect: "manual" });
      while ([301, 302, 303, 307, 308].includes(res.status) && redirect_chain.length < MAX_HOPS) {
        const loc = res.headers.get("location");
        if (!loc) break;
        redirect_chain.push(current);
        current = new URL(loc, current).toString();
        res = await guardedFetch(current, { redirect: "manual" });
      }
      final_url = current;
      html = res.text;
    }

    let rel_canonical: string | null = extractLinkHref(html, "canonical");
    if (rel_canonical) {
      try {
        rel_canonical = new URL(rel_canonical, final_url).toString();
      } catch {
        // leave as-is if it can't be resolved
      }
    }

    let og_url: string | null = extractMetaContent(html, "og:url");
    if (og_url) {
      try {
        og_url = new URL(og_url, final_url).toString();
      } catch {
        // leave as-is if it can't be resolved
      }
    }

    const normalized_url = normalizeUrl(final_url);

    return { final_url, redirect_chain, rel_canonical, og_url, normalized_url };
  },
};
