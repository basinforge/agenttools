import { describe, it, expect } from "vitest";
import { vuln_lookup, lookupVulns, FetchFn } from "../src/tools/vuln_lookup";
import { Env } from "../src/lib/types";
import { GuardedResponse } from "../src/lib/fetch_guard";

const env = {} as Env;

function jsonResponse(status: number, body: unknown): GuardedResponse {
  return {
    status,
    headers: new Headers({ "content-type": "application/json" }),
    text: JSON.stringify(body),
    truncated: false,
    finalUrl: "https://api.osv.dev/v1/query",
    latencyMs: 8,
  };
}

const sampleOsvVuln = {
  id: "GHSA-test-0001",
  summary: "Test vulnerability",
  severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }],
  affected: [
    {
      package: { name: "example-pkg", ecosystem: "npm" },
      ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "2.0.0" }] }],
    },
  ],
  references: [
    { type: "ADVISORY", url: "https://example.com/advisory" },
    { type: "WEB", url: "https://example.com/web" },
    { type: "FIX", url: "https://example.com/fix" },
    { type: "REPORT", url: "https://example.com/report" },
  ],
};

describe("vuln_lookup", () => {
  it("returns reshaped vulnerabilities when OSV reports some", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(200, { vulns: [sampleOsvVuln] });
    const r = await lookupVulns("example-pkg", "1.0.0", "npm", fetchImpl);
    expect(r).toHaveLength(1);
    expect(r[0].id).toBe("GHSA-test-0001");
    expect(r[0].summary).toBe("Test vulnerability");
    expect(r[0].fixed_versions).toEqual(["2.0.0"]);
    expect(r[0].affected_ranges).toEqual(["ECOSYSTEM: introduced 0, fixed 2.0.0"]);
    expect(r[0].references).toHaveLength(3); // capped at 3
    expect(r[0].severity).toBe("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H");
  });

  it("returns an empty array when OSV reports no vulnerabilities", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(200, { vulns: [] });
    const r = await lookupVulns("safe-pkg", "1.0.0", "npm", fetchImpl);
    expect(r).toEqual([]);
  });

  it("returns an empty array when OSV omits the vulns key entirely", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(200, {});
    const r = await lookupVulns("safe-pkg", "1.0.0", "npm", fetchImpl);
    expect(r).toEqual([]);
  });

  it("sorts results by id", async () => {
    const fetchImpl: FetchFn = async () =>
      jsonResponse(200, {
        vulns: [
          { ...sampleOsvVuln, id: "GHSA-zzzz-0002" },
          { ...sampleOsvVuln, id: "GHSA-aaaa-0001" },
        ],
      });
    const r = await lookupVulns("example-pkg", "1.0.0", "npm", fetchImpl);
    expect(r.map((v) => v.id)).toEqual(["GHSA-aaaa-0001", "GHSA-zzzz-0002"]);
  });

  it("posts the correct OSV query body", async () => {
    let capturedBody = "";
    const fetchImpl: FetchFn = async (url, init) => {
      capturedBody = String(init?.body);
      expect(url).toBe("https://api.osv.dev/v1/query");
      expect(init?.method).toBe("POST");
      return jsonResponse(200, { vulns: [] });
    };
    await lookupVulns("django", "3.2.0", "PyPI", fetchImpl);
    expect(JSON.parse(capturedBody)).toEqual({
      package: { name: "django", ecosystem: "PyPI" },
      version: "3.2.0",
    });
  });

  it("throws a 502 on a non-200 OSV response", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(500, { error: "internal" });
    await expect(lookupVulns("x", "1.0.0", "npm", fetchImpl)).rejects.toMatchObject({ status: 502 });
  });

  it("rejects an ecosystem other than npm/PyPI at the handler layer", async () => {
    await expect(
      vuln_lookup.handler({ name: "x", version: "1.0.0", ecosystem: "pypi" } as any, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a missing version", async () => {
    await expect(vuln_lookup.handler({ name: "x", ecosystem: "npm" } as any, env)).rejects.toThrow();
  });

  it("example in the registry actually works as documented (mocked, no known vulns)", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(200, { vulns: [] });
    const input = vuln_lookup.example.input as { name: string; version: string; ecosystem: "npm" | "PyPI" };
    const r = await lookupVulns(input.name, input.version, input.ecosystem, fetchImpl);
    expect(r).toEqual(vuln_lookup.example.output);
  });

  it("reshapes a real-world-style multi-package OSV advisory (captured from a live OSV.dev lookup)", async () => {
    // Trimmed real response shape for lodash's GHSA-p6mc-m468-83gw prototype-pollution
    // advisory, captured via a live smoke test against api.osv.dev.
    const realVuln = {
      id: "GHSA-p6mc-m468-83gw",
      summary: "Prototype Pollution in lodash",
      database_specific: { severity: "HIGH" },
      affected: [
        {
          package: { name: "lodash", ecosystem: "npm" },
          ranges: [{ type: "SEMVER", events: [{ introduced: "3.7.0" }, { fixed: "4.17.19" }] }],
        },
      ],
      references: [
        { type: "ADVISORY", url: "https://nvd.nist.gov/vuln/detail/CVE-2020-8203" },
        { type: "WEB", url: "https://github.com/lodash/lodash/issues/4744" },
        { type: "WEB", url: "https://github.com/lodash/lodash/issues/4874" },
        { type: "WEB", url: "https://github.com/github/advisory-database/pull/2884" },
      ],
    };
    const fetchImpl: FetchFn = async () => jsonResponse(200, { vulns: [realVuln] });
    const r = await lookupVulns("lodash", "4.17.15", "npm", fetchImpl);
    expect(r).toEqual([
      {
        id: "GHSA-p6mc-m468-83gw",
        summary: "Prototype Pollution in lodash",
        severity: "HIGH",
        affected_ranges: ["SEMVER: introduced 3.7.0, fixed 4.17.19"],
        fixed_versions: ["4.17.19"],
        references: [
          "https://nvd.nist.gov/vuln/detail/CVE-2020-8203",
          "https://github.com/lodash/lodash/issues/4744",
          "https://github.com/lodash/lodash/issues/4874",
        ],
      },
    ]);
  });

  it("determinism: same mocked input twice gives identical output", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(200, { vulns: [sampleOsvVuln] });
    const a = await lookupVulns("example-pkg", "1.0.0", "npm", fetchImpl);
    const b = await lookupVulns("example-pkg", "1.0.0", "npm", fetchImpl);
    expect(a).toEqual(b);
  });
});
