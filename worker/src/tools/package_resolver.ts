import { Tool, ToolError } from "../lib/types";
import { guardedFetch, GuardedResponse } from "../lib/fetch_guard";

/**
 * Resolve an npm or PyPI package name to its canonical repo, latest version,
 * license, description, and dependencies. Uses only free, keyless registry
 * endpoints (registry.npmjs.org, pypi.org) via guardedFetch.
 */

export type FetchFn = (url: string, init?: RequestInit) => Promise<GuardedResponse>;

interface PackageInfo {
  canonical_repo: string | null;
  latest_version: string;
  license: string | null;
  description: string | null;
  dependencies: Record<string, string> | string[];
  published_at: string | null;
  deprecated?: string;
}

function normalizeRepoUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let url = raw.trim();
  url = url.replace(/^git\+/, "");
  url = url.replace(/\.git$/, "");
  url = url.replace(/^git:\/\//, "https://");
  url = url.replace(/^ssh:\/\/git@/, "https://");
  if (url.startsWith("git@")) {
    url = "https://" + url.slice("git@".length).replace(":", "/");
  }
  return url;
}

async function resolveNpm(name: string, fetchImpl: FetchFn): Promise<PackageInfo> {
  const url = `https://registry.npmjs.org/${name}`;
  let res: GuardedResponse;
  try {
    res = await fetchImpl(url, { method: "GET" });
  } catch (e) {
    throw new ToolError(`failed to reach npm registry: ${(e as Error).message}`, 502);
  }
  if (res.status === 404) {
    throw new ToolError(`npm package '${name}' not found in registry.npmjs.org`, 422);
  }
  if (res.status !== 200) {
    throw new ToolError(`npm registry returned status ${res.status} for '${name}': ${res.text.slice(0, 300)}`, 502);
  }
  let data: any;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw new ToolError("npm registry returned a non-JSON response", 502);
  }

  const latest: string | undefined = data["dist-tags"]?.latest;
  if (!latest || !data.versions?.[latest]) {
    throw new ToolError(`npm registry response for '${name}' has no resolvable latest version`, 502);
  }
  const versionInfo = data.versions[latest];
  const repo = normalizeRepoUrl(versionInfo.repository?.url ?? data.repository?.url ?? versionInfo.repository);
  const publishedAt = data.time?.[latest] ?? null;
  const deprecated = typeof versionInfo.deprecated === "string" ? versionInfo.deprecated : undefined;

  return {
    canonical_repo: repo,
    latest_version: latest,
    license: versionInfo.license ?? data.license ?? null,
    description: versionInfo.description ?? data.description ?? null,
    dependencies: versionInfo.dependencies ?? {},
    published_at: publishedAt,
    ...(deprecated ? { deprecated } : {}),
  };
}

async function resolvePypi(name: string, fetchImpl: FetchFn): Promise<PackageInfo> {
  const url = `https://pypi.org/pypi/${encodeURIComponent(name)}/json`;
  let res: GuardedResponse;
  try {
    res = await fetchImpl(url, { method: "GET" });
  } catch (e) {
    throw new ToolError(`failed to reach PyPI: ${(e as Error).message}`, 502);
  }
  if (res.status === 404) {
    throw new ToolError(`PyPI package '${name}' not found`, 422);
  }
  if (res.status !== 200) {
    throw new ToolError(`PyPI returned status ${res.status} for '${name}': ${res.text.slice(0, 300)}`, 502);
  }
  let data: any;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw new ToolError("PyPI returned a non-JSON response", 502);
  }

  const info = data.info ?? {};
  const latest: string | undefined = info.version;
  if (!latest) {
    throw new ToolError(`PyPI response for '${name}' has no resolvable latest version`, 502);
  }
  const releaseFiles: any[] = Array.isArray(data.releases?.[latest]) ? data.releases[latest] : [];
  const publishedAt = releaseFiles.length > 0 ? releaseFiles[0].upload_time_iso_8601 ?? null : null;
  const allYanked = releaseFiles.length > 0 && releaseFiles.every((f) => f.yanked === true);

  const repo =
    normalizeRepoUrl(info.project_urls?.Repository ?? info.project_urls?.Source ?? info.project_urls?.Homepage) ??
    normalizeRepoUrl(info.home_page);

  const dependencies: string[] = Array.isArray(info.requires_dist) ? info.requires_dist : [];

  return {
    canonical_repo: repo,
    latest_version: latest,
    license: info.license || null,
    description: info.summary ?? null,
    dependencies,
    published_at: publishedAt,
    ...(allYanked ? { deprecated: "all files for the latest release are yanked on PyPI" } : {}),
  };
}

export async function resolvePackage(
  name: string,
  ecosystem: "npm" | "pypi",
  fetchImpl: FetchFn = guardedFetch
): Promise<PackageInfo> {
  return ecosystem === "npm" ? resolveNpm(name, fetchImpl) : resolvePypi(name, fetchImpl);
}

export const package_resolver: Tool = {
  name: "package_resolver",
  description:
    "Resolve an npm or PyPI package name to its canonical repo, latest version, " +
    "license, description, and dependencies, using only the free, keyless " +
    "public registries (registry.npmjs.org, pypi.org). Input: {name: string, " +
    "ecosystem: 'npm'|'pypi'}. Output: {canonical_repo: string|null, " +
    "latest_version, license: string|null, description: string|null, " +
    "dependencies (of the latest version — an object of name->range for npm, " +
    "an array of raw requirement strings for pypi), published_at: ISO " +
    "8601|null, deprecated?: string}. Unknown packages throw a 422 with the " +
    "registry's own not-found response. Use this instead of scraping a " +
    "registry web page or guessing a package's repo URL.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Package name, e.g. 'react' or 'requests'." },
      ecosystem: { type: "string", enum: ["npm", "pypi"] },
    },
    required: ["name", "ecosystem"],
  },
  example: {
    input: { name: "left-pad", ecosystem: "npm" },
    output: {
      canonical_repo: "https://github.com/stevemao/left-pad",
      latest_version: "1.3.0",
      license: "WTFPL",
      description: "String left pad",
      dependencies: {},
      published_at: "2018-04-09T01:10:45.796Z",
      deprecated: "use String.prototype.padStart()",
    },
  },
  async handler(input: { name: string; ecosystem: string }) {
    if (typeof input.name !== "string" || input.name.length === 0) {
      throw new ToolError("name must be a non-empty string");
    }
    if (input.name.length > 256) {
      throw new ToolError("name exceeds 256 char limit", 413);
    }
    if (input.ecosystem !== "npm" && input.ecosystem !== "pypi") {
      throw new ToolError("ecosystem must be 'npm' or 'pypi'", 422);
    }
    return resolvePackage(input.name, input.ecosystem);
  },
};
