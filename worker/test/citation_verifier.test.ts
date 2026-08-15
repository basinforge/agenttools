import { describe, it, expect, vi, afterEach } from "vitest";
import { citation_verifier, stripToText, findBestFuzzyEvidence } from "../src/tools/citation_verifier";
import { Env } from "../src/lib/types";

const env = {} as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("citation_verifier", () => {
  it("finds an exact substring match (case/whitespace normalized)", async () => {
    const r: any = await citation_verifier.handler(
      { html: "<p>The  Sky   is   BLUE today.</p>", claim: "the sky is blue" },
      env
    );
    expect(r.found_exact).toBe(true);
  });

  it("does not find an exact match when wording differs", async () => {
    const r: any = await citation_verifier.handler(
      { html: "<p>The sky appears blue due to Rayleigh scattering.</p>", claim: "the sky is green" },
      env
    );
    expect(r.found_exact).toBe(false);
  });

  it("fuzzy-matches a close paraphrase via token overlap", async () => {
    const r: any = await citation_verifier.handler(
      {
        html: "<p>Rising global temperatures are largely driven by human greenhouse gas emissions.</p>",
        claim: "human emissions drive rising global temperatures",
      },
      env
    );
    expect(r.found_fuzzy).toBe(true);
    expect(r.best_evidence.overlap_score).toBeGreaterThanOrEqual(0.6);
  });

  it("reports low overlap as not found", async () => {
    const r: any = await citation_verifier.handler(
      { html: "<p>Bananas are a good source of potassium.</p>", claim: "quantum computers use qubits" },
      env
    );
    expect(r.found_fuzzy).toBe(false);
    expect(r.found_exact).toBe(false);
  });

  it("strips script/style tags before matching", async () => {
    const html = "<style>.x{color:red}</style><script>var secretClaim='hidden';</script><p>Visible text only.</p>";
    const text = stripToText(html);
    expect(text).not.toContain("color:red");
    expect(text).not.toContain("secretClaim");
    expect(text).toContain("Visible text only.");
  });

  it("extracts page_title from <title>", async () => {
    const r: any = await citation_verifier.handler(
      { html: "<html><head><title>My Page</title></head><body><p>hello world</p></body></html>", claim: "hello" },
      env
    );
    expect(r.page_title).toBe("My Page");
  });

  it("page_title is null when absent", async () => {
    const r: any = await citation_verifier.handler({ html: "<p>no title here</p>", claim: "x" }, env);
    expect(r.page_title).toBeNull();
  });

  it("fetches via guardedFetch when url is given", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html><body><p>Fetched page content example.</p></body></html>", { status: 200 }))
    );
    const r: any = await citation_verifier.handler(
      { url: "https://example.com/page", claim: "fetched page content" },
      env
    );
    expect(r.found_exact).toBe(true);
  });

  it("rejects when neither url nor html given", async () => {
    await expect(citation_verifier.handler({ claim: "x" } as any, env)).rejects.toThrowError(/exactly one/);
  });

  it("rejects when both url and html given", async () => {
    await expect(
      citation_verifier.handler({ url: "https://example.com", html: "<p>x</p>", claim: "x" } as any, env)
    ).rejects.toThrowError(/exactly one/);
  });

  it("rejects empty claim", async () => {
    await expect(citation_verifier.handler({ html: "<p>x</p>", claim: "" } as any, env)).rejects.toThrowError(
      /non-empty/
    );
  });

  it("rejects when the page has no extractable text", async () => {
    await expect(
      citation_verifier.handler({ html: "<script>x=1</script><style>.a{}</style>", claim: "hello" } as any, env)
    ).rejects.toThrowError(/no extractable text/);
  });

  it("rejects oversized input", async () => {
    await expect(
      citation_verifier.handler({ html: "a".repeat(1_000_001), claim: "x" } as any, env)
    ).rejects.toThrowError(/1MB/);
  });

  it("example in the registry actually works as documented", async () => {
    const r = await citation_verifier.handler(citation_verifier.example.input as any, env);
    expect(r).toEqual(citation_verifier.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { html: "<p>Water boils at 100 degrees Celsius at sea level.</p>", claim: "water boils at 100 degrees" };
    const a = await citation_verifier.handler(input, env);
    const b = await citation_verifier.handler(input, env);
    expect(a).toEqual(b);
  });
});

describe("findBestFuzzyEvidence (pure, no network)", () => {
  it("returns null evidence for empty claim tokens", () => {
    const r = findBestFuzzyEvidence("some text here", "!!!");
    expect(r.best_evidence).toBeNull();
    expect(r.found_fuzzy).toBe(false);
  });

  it("returns null evidence for empty text", () => {
    const r = findBestFuzzyEvidence("", "some claim");
    expect(r.best_evidence).toBeNull();
  });
});
