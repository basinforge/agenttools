import { describe, it, expect, vi, afterEach } from "vitest";
import { robots_llmstxt_check, parseRobots, matchRobots } from "../src/tools/robots_llmstxt_check";
import { Env } from "../src/lib/types";

const env = {} as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

const SAMPLE_ROBOTS = `
User-agent: *
Disallow: /private/
Allow: /private/public-ok

User-agent: GPTBot
Disallow: /
Allow: /blog/
Crawl-delay: 5

Sitemap: https://example.com/sitemap.xml
`;

describe("parseRobots / matchRobots (pure, no network)", () => {
  it("parses groups, rules, crawl-delay and sitemaps", () => {
    const parsed = parseRobots(SAMPLE_ROBOTS);
    expect(parsed.sitemaps).toEqual(["https://example.com/sitemap.xml"]);
    expect(parsed.groups.length).toBe(2);
    expect(parsed.groups[1].userAgents).toEqual(["gptbot"]);
    expect(parsed.groups[1].crawlDelay).toBe(5);
  });

  it("default UA (*) is disallowed under /private/", () => {
    const parsed = parseRobots(SAMPLE_ROBOTS);
    const r = matchRobots(parsed, "*", "/private/secret");
    expect(r.may_fetch).toBe(false);
  });

  it("longest match wins: more specific Allow overrides a shorter Disallow", () => {
    const parsed = parseRobots(SAMPLE_ROBOTS);
    const r = matchRobots(parsed, "*", "/private/public-ok");
    expect(r.may_fetch).toBe(true);
  });

  it("selects the more specific UA group over the wildcard group", () => {
    const parsed = parseRobots(SAMPLE_ROBOTS);
    const r = matchRobots(parsed, "GPTBot", "/other-page");
    expect(r.may_fetch).toBe(false); // GPTBot group disallows / entirely except /blog/
    const r2 = matchRobots(parsed, "GPTBot", "/blog/post-1");
    expect(r2.may_fetch).toBe(true);
    expect(r2.crawl_delay).toBe(5);
  });

  it("unknown UA falls back to the wildcard group", () => {
    const parsed = parseRobots(SAMPLE_ROBOTS);
    const r = matchRobots(parsed, "SomeOtherBot", "/private/x");
    expect(r.may_fetch).toBe(false);
  });

  it("no matching group at all: default allow", () => {
    const parsed = parseRobots("User-agent: OnlyThisBot\nDisallow: /");
    const r = matchRobots(parsed, "*", "/anything");
    expect(r.may_fetch).toBe(true);
    expect(r.matched_rules).toEqual([]);
  });

  it("empty Disallow value means no restriction", () => {
    const parsed = parseRobots("User-agent: *\nDisallow:");
    const r = matchRobots(parsed, "*", "/anything");
    expect(r.may_fetch).toBe(true);
  });

  it("wildcard (*) pattern matching", () => {
    const parsed = parseRobots("User-agent: *\nDisallow: /files/*.pdf");
    expect(matchRobots(parsed, "*", "/files/report.pdf").may_fetch).toBe(false);
    expect(matchRobots(parsed, "*", "/files/report.docx").may_fetch).toBe(true);
  });

  it("end-anchor ($) pattern matching", () => {
    const parsed = parseRobots("User-agent: *\nDisallow: /page$");
    expect(matchRobots(parsed, "*", "/page").may_fetch).toBe(false);
    expect(matchRobots(parsed, "*", "/page/extra").may_fetch).toBe(true);
  });

  it("tie between allow and disallow of equal length: allow wins", () => {
    const parsed = parseRobots("User-agent: *\nDisallow: /abc\nAllow: /abc");
    const r = matchRobots(parsed, "*", "/abc");
    expect(r.may_fetch).toBe(true);
  });

  it("comments and blank lines are ignored", () => {
    const parsed = parseRobots("# comment\nUser-agent: *\n# another comment\nDisallow: /x  # inline comment\n");
    const r = matchRobots(parsed, "*", "/x");
    expect(r.may_fetch).toBe(false);
  });

  it("consecutive User-agent lines share one group", () => {
    const parsed = parseRobots("User-agent: a\nUser-agent: b\nDisallow: /shared\n");
    expect(matchRobots(parsed, "a", "/shared").may_fetch).toBe(false);
    expect(matchRobots(parsed, "b", "/shared").may_fetch).toBe(false);
  });
});

describe("robots_llmstxt_check handler", () => {
  function stubFetch(robotsBody: string | null, llmsBody: string | null) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => {
        if (u.endsWith("/robots.txt")) {
          return robotsBody === null
            ? new Response(null, { status: 404 })
            : new Response(robotsBody, { status: 200 });
        }
        if (u.endsWith("/llms.txt")) {
          return llmsBody === null ? new Response(null, { status: 404 }) : new Response(llmsBody, { status: 200 });
        }
        return new Response(null, { status: 404 });
      })
    );
  }

  it("reports exists:false for both when neither file is present", async () => {
    stubFetch(null, null);
    const r: any = await robots_llmstxt_check.handler({ domain_or_url: "example.com" }, env);
    expect(r.robots.exists).toBe(false);
    expect(r.robots.may_fetch).toBe(true);
    expect(r.llms_txt.exists).toBe(false);
  });

  it("reports robots.txt content and evaluates the given path", async () => {
    stubFetch(SAMPLE_ROBOTS, null);
    const r: any = await robots_llmstxt_check.handler(
      { domain_or_url: "https://example.com/private/secret", user_agent: "*" },
      env
    );
    expect(r.robots.exists).toBe(true);
    expect(r.robots.may_fetch).toBe(false);
    expect(r.robots.sitemaps).toEqual(["https://example.com/sitemap.xml"]);
  });

  it("reports llms.txt content up to 2000 chars", async () => {
    stubFetch(null, "Hello llms.txt content");
    const r: any = await robots_llmstxt_check.handler({ domain_or_url: "example.com" }, env);
    expect(r.llms_txt.exists).toBe(true);
    expect(r.llms_txt.first_2000_chars).toBe("Hello llms.txt content");
  });

  it("truncates llms.txt content to 2000 chars", async () => {
    stubFetch(null, "x".repeat(3000));
    const r: any = await robots_llmstxt_check.handler({ domain_or_url: "example.com" }, env);
    expect(r.llms_txt.first_2000_chars.length).toBe(2000);
  });

  it("defaults user_agent to '*' and path to '/' for a bare domain", async () => {
    stubFetch("User-agent: *\nDisallow: /\n", null);
    const r: any = await robots_llmstxt_check.handler({ domain_or_url: "example.com" }, env);
    expect(r.robots.may_fetch).toBe(false);
  });

  it("rejects an empty domain_or_url", async () => {
    await expect(robots_llmstxt_check.handler({ domain_or_url: "" } as any, env)).rejects.toThrowError(
      /non-empty/
    );
  });

  it("example in the registry actually works as documented", async () => {
    stubFetch(null, null);
    const r = await robots_llmstxt_check.handler(robots_llmstxt_check.example.input as any, env);
    expect(r).toEqual(robots_llmstxt_check.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    stubFetch(SAMPLE_ROBOTS, "some llms content");
    const input = { domain_or_url: "https://example.com/blog/post-1", user_agent: "GPTBot" };
    const a = await robots_llmstxt_check.handler(input, env);
    const b = await robots_llmstxt_check.handler(input, env);
    expect(a).toEqual(b);
  });
});
