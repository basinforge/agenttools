import { Tool, ToolError } from "../lib/types";
import { guardedFetch, GuardedResponse } from "../lib/fetch_guard";

/**
 * Look up known vulnerabilities for a package@version via the free, keyless
 * OSV.dev API (POST https://api.osv.dev/v1/query). Pure pass-through/reshape
 * of OSV's response — an empty array means no known vulnerabilities were
 * found, NOT that the package is proven safe (OSV's database is incomplete
 * and volunteer-maintained).
 */

export type FetchFn = (url: string, init?: RequestInit) => Promise<GuardedResponse>;

const OSV_QUERY_URL = "https://api.osv.dev/v1/query";

interface VulnResult {
  id: string;
  summary: string;
  severity: string | null;
  affected_ranges: string[];
  fixed_versions: string[];
  references: string[];
}

function describeRange(range: any): string {
  const type = range?.type ?? "UNKNOWN";
  const events: any[] = Array.isArray(range?.events) ? range.events : [];
  const parts = events.map((e) => {
    const [key, value] = Object.entries(e)[0] ?? ["event", "?"];
    return `${key} ${value}`;
  });
  return `${type}: ${parts.join(", ")}`;
}

function extractFixedVersions(affected: any[]): string[] {
  const fixed = new Set<string>();
  for (const a of affected) {
    for (const range of a?.ranges ?? []) {
      for (const event of range?.events ?? []) {
        if (typeof event?.fixed === "string") fixed.add(event.fixed);
      }
    }
  }
  return [...fixed];
}

function reshapeVuln(v: any): VulnResult {
  const affected: any[] = Array.isArray(v.affected) ? v.affected : [];
  const ranges: string[] = [];
  for (const a of affected) {
    for (const range of a?.ranges ?? []) {
      ranges.push(describeRange(range));
    }
  }
  const severity =
    (Array.isArray(v.severity) && v.severity.length > 0 ? v.severity[0].score : null) ??
    v.database_specific?.severity ??
    null;
  const references: string[] = Array.isArray(v.references)
    ? v.references.slice(0, 3).map((r: any) => r.url).filter((u: unknown) => typeof u === "string")
    : [];

  return {
    id: v.id,
    summary: v.summary ?? (typeof v.details === "string" ? v.details.split("\n")[0] : "") ?? "",
    severity,
    affected_ranges: ranges,
    fixed_versions: extractFixedVersions(affected),
    references,
  };
}

export async function lookupVulns(
  name: string,
  version: string,
  ecosystem: "npm" | "PyPI",
  fetchImpl: FetchFn = guardedFetch
): Promise<VulnResult[]> {
  let res: GuardedResponse;
  try {
    res = await fetchImpl(OSV_QUERY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ package: { name, ecosystem }, version }),
    });
  } catch (e) {
    throw new ToolError(`failed to reach api.osv.dev: ${(e as Error).message}`, 502);
  }
  if (res.status !== 200) {
    throw new ToolError(`OSV.dev returned status ${res.status}: ${res.text.slice(0, 300)}`, 502);
  }
  let data: any;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw new ToolError("OSV.dev returned a non-JSON response", 502);
  }
  const vulns: any[] = Array.isArray(data.vulns) ? data.vulns : [];
  return vulns.map(reshapeVuln).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export const vuln_lookup: Tool = {
  name: "vuln_lookup",
  description:
    "Look up known vulnerabilities for a package@version via the free, keyless " +
    "OSV.dev database. Input: {name: string, version: string, ecosystem: " +
    "'npm'|'PyPI'} (ecosystem strings match OSV's own case-sensitive values). " +
    "Output: an array of {id, summary, severity: string|null, " +
    "affected_ranges: string[], fixed_versions: string[], references: " +
    "string[] (max 3 URLs)}, sorted by id. An EMPTY array means no known " +
    "vulnerability was found for this exact package/version in OSV's database " +
    "— this is NOT proof the package is safe; OSV's coverage is incomplete and " +
    "community-maintained, and a package can have unreported or undisclosed " +
    "vulnerabilities. Use before deploying or recommending a dependency " +
    "version, not as a sole safety gate.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Package name, e.g. 'lodash' or 'django'." },
      version: { type: "string", description: "Exact version string to check, e.g. '4.17.15'." },
      ecosystem: { type: "string", enum: ["npm", "PyPI"] },
    },
    required: ["name", "version", "ecosystem"],
  },
  example: {
    input: { name: "left-pad", version: "1.3.0", ecosystem: "npm" },
    output: [],
  },
  async handler(input: { name: string; version: string; ecosystem: string }) {
    if (typeof input.name !== "string" || input.name.length === 0) {
      throw new ToolError("name must be a non-empty string");
    }
    if (typeof input.version !== "string" || input.version.length === 0) {
      throw new ToolError("version must be a non-empty string");
    }
    if (input.ecosystem !== "npm" && input.ecosystem !== "PyPI") {
      throw new ToolError("ecosystem must be exactly 'npm' or 'PyPI'", 422);
    }
    return lookupVulns(input.name, input.version, input.ecosystem);
  },
};
