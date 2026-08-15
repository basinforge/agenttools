import { Tool, ToolError, Env } from "../lib/types";
import { guardedFetch } from "../lib/fetch_guard";

/**
 * citation_verifier — TEXTUAL containment check, not semantic fact-checking.
 * Deterministic string/token matching only. No LLM, no meaning inference.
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

function extractTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return null;
  const t = decodeEntities(m[1]).replace(/\s+/g, " ").trim();
  return t.length > 0 ? t : null;
}

/** Strip <script>/<style>/comments/tags, decode entities, collapse whitespace. */
export function stripToText(html: string): string {
  let s = html;
  s = s.replace(/<script[\s\S]*?<\/script>/gi, " ");
  s = s.replace(/<style[\s\S]*?<\/style>/gi, " ");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  s = s.replace(/\s+/g, " ").trim();
  return s;
}

function normalizeForExactMatch(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

interface Token {
  token: string;
  start: number;
  end: number;
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const re = /[\p{L}\p{N}']+/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out.push({ token: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

export interface Evidence {
  quote: string;
  char_offset: number;
  overlap_score: number;
}

/**
 * Pure fuzzy matcher: slides a window (sized to the claim's token count) over
 * the page text and finds the window with the highest unique-token overlap
 * against the claim's tokens. Exported for network-free unit testing.
 */
export function findBestFuzzyEvidence(
  text: string,
  claim: string
): { found_fuzzy: boolean; best_evidence: Evidence | null } {
  const textTokens = tokenize(text);
  const claimTokens = tokenize(claim);
  const claimSet = new Set(claimTokens.map((t) => t.token));

  if (claimSet.size === 0 || textTokens.length === 0) {
    return { found_fuzzy: false, best_evidence: null };
  }

  // Window is sized to the claim length plus slack (to tolerate reordering and
  // interleaved words within a sentence), capped at the page's total token count.
  const windowSize = Math.min(Math.max(claimTokens.length + 10, 1), textTokens.length);
  let best = { overlap: 0, start: textTokens[0].start, end: textTokens[0].end };

  for (let i = 0; i + windowSize <= textTokens.length; i++) {
    const windowTokens = textTokens.slice(i, i + windowSize);
    const windowSet = new Set(windowTokens.map((t) => t.token));
    let matchCount = 0;
    for (const t of claimSet) if (windowSet.has(t)) matchCount++;
    const overlap = matchCount / claimSet.size;
    if (overlap > best.overlap) {
      best = { overlap, start: windowTokens[0].start, end: windowTokens[windowTokens.length - 1].end };
    }
  }

  let quote = text.slice(best.start, best.end);
  if (quote.length > 300) quote = quote.slice(0, 300);

  return {
    found_fuzzy: best.overlap >= 0.6,
    best_evidence: {
      quote,
      char_offset: best.start,
      overlap_score: Math.round(best.overlap * 1000) / 1000,
    },
  };
}

export function verifyClaimAgainstText(text: string, claim: string) {
  const found_exact = normalizeForExactMatch(text).includes(normalizeForExactMatch(claim));
  const { found_fuzzy, best_evidence } = findBestFuzzyEvidence(text, claim);
  return { found_exact, found_fuzzy, best_evidence };
}

export const citation_verifier: Tool = {
  name: "citation_verifier",
  description:
    "Check whether a claim's exact wording (or a close paraphrase's tokens) appears " +
    "on a web page. This is a TEXTUAL containment check, not semantic fact-checking — " +
    "it never judges whether the page's content is true, only whether the claim's " +
    "words show up there. Input: {url or html, claim}. Provide exactly one of `url` " +
    "(fetched via a guarded HTTP GET, http/https only, private hosts blocked) or " +
    "`html` (raw HTML string, useful for testing or pre-fetched pages). Output: " +
    "{found_exact (case/whitespace-normalized substring match), found_fuzzy (token " +
    "overlap >= 0.6 between claim words and a sliding text window), best_evidence: " +
    "{quote (<=300 chars), char_offset, overlap_score} or null, page_title}. Scripts, " +
    "styles, and tags are stripped before matching. Deterministic, no LLM.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "Page URL to fetch (http/https only)." },
      html: {
        type: "string",
        description: "Raw HTML to check instead of fetching a URL. Provide exactly one of url/html.",
      },
      claim: { type: "string", description: "The claim text to look for on the page." },
    },
    required: ["claim"],
  },
  example: {
    input: {
      html:
        "<html><head><title>Coffee Facts</title></head><body><script>ignore()</script>" +
        "<p>Coffee is the second most traded commodity in the world after oil, " +
        "according to several industry reports.</p></body></html>",
      claim: "Coffee is the second most traded commodity in the world",
    },
    output: {
      found_exact: true,
      found_fuzzy: true,
      best_evidence: {
        quote:
          "Coffee Facts Coffee is the second most traded commodity in the world after oil, according to several industry reports",
        char_offset: 0,
        overlap_score: 1,
      },
      page_title: "Coffee Facts",
    },
  },
  async handler(input: { url?: string; html?: string; claim: string }, env: Env) {
    if (typeof input.claim !== "string" || input.claim.trim().length === 0) {
      throw new ToolError("claim must be a non-empty string");
    }
    if (!input.url && !input.html) {
      throw new ToolError("provide exactly one of url or html");
    }
    if (input.url && input.html) {
      throw new ToolError("provide exactly one of url or html, not both");
    }
    if ((input.html?.length ?? 0) + input.claim.length > MAX_INPUT_BYTES) {
      throw new ToolError("input exceeds 1MB limit", 413);
    }

    let html: string;
    if (input.html !== undefined) {
      html = input.html;
    } else {
      const res = await guardedFetch(input.url as string);
      html = res.text;
    }

    const page_title = extractTitle(html);
    const text = stripToText(html);
    if (text.length === 0) {
      throw new ToolError("no extractable text found in the page/html", 422);
    }

    const { found_exact, found_fuzzy, best_evidence } = verifyClaimAgainstText(text, input.claim);

    return { found_exact, found_fuzzy, best_evidence, page_title };
  },
};
