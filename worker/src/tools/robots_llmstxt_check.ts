import { Tool, ToolError, Env } from "../lib/types";
import { guardedFetch } from "../lib/fetch_guard";

/**
 * robots_llmstxt_check — hand-rolled robots.txt matcher per RFC 9309
 * (longest-match wins; allow beats disallow on a tie) plus llms.txt
 * presence/content. No dependency, no LLM.
 */

interface RawRule {
  type: "allow" | "disallow";
  pattern: string;
}

interface Group {
  userAgents: string[]; // lowercased product tokens, e.g. "*", "gptbot"
  rules: RawRule[];
  crawlDelay?: number;
}

export interface ParsedRobots {
  groups: Group[];
  sitemaps: string[];
}

/** Parse robots.txt text into UA groups + rules + global sitemaps. Pure, no network. */
export function parseRobots(text: string): ParsedRobots {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | null = null;
  let sawRuleSinceLastUA = true; // true means a new "User-agent" line starts a fresh group

  const lines = text.split(/\r\n|\r|\n/);
  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === "user-agent") {
      const ua = value.toLowerCase();
      if (current && sawRuleSinceLastUA === false) {
        // consecutive User-agent lines belong to the same group
        current.userAgents.push(ua);
      } else {
        current = { userAgents: [ua], rules: [] };
        groups.push(current);
        sawRuleSinceLastUA = false;
      }
      continue;
    }
    if (field === "allow" || field === "disallow") {
      if (!current) continue; // rule with no preceding user-agent: ignore
      sawRuleSinceLastUA = true;
      if (value === "") continue; // empty Disallow == no restriction; nothing to record
      current.rules.push({ type: field, pattern: value });
      continue;
    }
    if (field === "crawl-delay") {
      if (!current) continue;
      const n = Number(value);
      if (!Number.isNaN(n)) current.crawlDelay = n;
      sawRuleSinceLastUA = true;
      continue;
    }
    if (field === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    // unknown field: ignore
  }

  return { groups, sitemaps };
}

function patternToRegex(pattern: string): RegExp {
  const endAnchor = pattern.endsWith("$");
  const body = endAnchor ? pattern.slice(0, -1) : pattern;
  let re = "";
  for (const ch of body) {
    if (ch === "*") re += ".*";
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + re + (endAnchor ? "$" : ""));
}

/** Select the most specific matching group(s) for a UA product token. */
function selectGroups(parsed: ParsedRobots, userAgent: string): Group[] {
  const uaToken = userAgent.toLowerCase().split("/")[0].trim();
  const exact = parsed.groups.filter((g) => g.userAgents.includes(uaToken));
  if (exact.length > 0) return exact;
  const wildcard = parsed.groups.filter((g) => g.userAgents.includes("*"));
  return wildcard;
}

export interface MatchedRule extends RawRule {
  matched: boolean;
}

export interface RobotsMatchResult {
  may_fetch: boolean;
  matched_rules: MatchedRule[];
  crawl_delay?: number;
}

/** Apply RFC 9309 matching: longest matching pattern wins; ties go to allow. */
export function matchRobots(parsed: ParsedRobots, userAgent: string, path: string): RobotsMatchResult {
  const groups = selectGroups(parsed, userAgent);
  if (groups.length === 0) {
    return { may_fetch: true, matched_rules: [] };
  }

  const allRules = groups.flatMap((g) => g.rules);
  const crawlDelay = groups.find((g) => g.crawlDelay !== undefined)?.crawlDelay;

  const matched_rules: MatchedRule[] = [];
  let best: { type: "allow" | "disallow"; length: number } | null = null;

  for (const rule of allRules) {
    let isMatch = false;
    try {
      isMatch = patternToRegex(rule.pattern).test(path);
    } catch {
      isMatch = false;
    }
    if (isMatch) {
      matched_rules.push({ ...rule, matched: true });
      const length = rule.pattern.length;
      if (
        !best ||
        length > best.length ||
        (length === best.length && rule.type === "allow" && best.type === "disallow")
      ) {
        best = { type: rule.type, length };
      }
    }
  }

  const may_fetch = best ? best.type === "allow" : true;
  const result: RobotsMatchResult = { may_fetch, matched_rules };
  if (crawlDelay !== undefined) result.crawl_delay = crawlDelay;
  return result;
}

function originAndPath(input: string): { origin: string; path: string } {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    try {
      url = new URL(`https://${input}`);
    } catch {
      throw new ToolError(`domain_or_url is not a valid domain or URL: ${input}`);
    }
  }
  const path = url.pathname + url.search;
  return { origin: `${url.protocol}//${url.host}`, path: path || "/" };
}

export const robots_llmstxt_check: Tool = {
  name: "robots_llmstxt_check",
  description:
    "Check a site's crawling policy for AI/bot agents: fetches /robots.txt and " +
    "/llms.txt from the domain's origin and evaluates them structurally (no LLM " +
    "involved). Input: {domain_or_url, user_agent?} — domain_or_url may be a bare " +
    "domain ('example.com') or a full URL with a path; user_agent defaults to '*'. " +
    "Output: {robots: {exists, may_fetch (per RFC 9309: longest matching Allow/" +
    "Disallow pattern wins, ties go to Allow, for the given user_agent and path), " +
    "matched_rules: [{type, pattern, matched}], crawl_delay?, sitemaps[]}, " +
    "llms_txt: {exists, first_2000_chars}}. Deterministic pattern matching " +
    "(hand-rolled, no dependency); use this before crawling a site to respect its " +
    "stated policy.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      domain_or_url: {
        type: "string",
        description: "A bare domain ('example.com') or a full URL whose path is checked against robots rules.",
      },
      user_agent: {
        type: "string",
        description: "User-agent product token to evaluate against (default '*').",
      },
    },
    required: ["domain_or_url"],
  },
  example: {
    input: { domain_or_url: "https://example.com/private/page", user_agent: "GPTBot" },
    output: {
      robots: { exists: false, may_fetch: true, matched_rules: [], sitemaps: [] },
      llms_txt: { exists: false, first_2000_chars: "" },
    },
  },
  async handler(input: { domain_or_url: string; user_agent?: string }, _env: Env) {
    if (typeof input.domain_or_url !== "string" || input.domain_or_url.length === 0) {
      throw new ToolError("domain_or_url must be a non-empty string");
    }
    const userAgent = typeof input.user_agent === "string" && input.user_agent.length > 0 ? input.user_agent : "*";

    const { origin, path } = originAndPath(input.domain_or_url);

    let robotsExists = false;
    let parsed: ParsedRobots = { groups: [], sitemaps: [] };
    try {
      const res = await guardedFetch(`${origin}/robots.txt`);
      if (res.status === 200) {
        robotsExists = true;
        parsed = parseRobots(res.text);
      }
    } catch {
      // treat fetch failure as "robots.txt does not exist"
      robotsExists = false;
    }

    const match = matchRobots(parsed, userAgent, path);

    let llmsExists = false;
    let llmsExcerpt = "";
    try {
      const res = await guardedFetch(`${origin}/llms.txt`);
      if (res.status === 200) {
        llmsExists = true;
        llmsExcerpt = res.text.slice(0, 2000);
      }
    } catch {
      llmsExists = false;
    }

    const robots: Record<string, unknown> = {
      exists: robotsExists,
      may_fetch: match.may_fetch,
      matched_rules: match.matched_rules,
      sitemaps: parsed.sitemaps,
    };
    if (match.crawl_delay !== undefined) robots.crawl_delay = match.crawl_delay;

    return {
      robots,
      llms_txt: { exists: llmsExists, first_2000_chars: llmsExcerpt },
    };
  },
};
