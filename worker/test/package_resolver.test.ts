import { describe, it, expect } from "vitest";
import { package_resolver, resolvePackage, FetchFn } from "../src/tools/package_resolver";
import { Env } from "../src/lib/types";
import { GuardedResponse } from "../src/lib/fetch_guard";

const env = {} as Env;

function jsonResponse(status: number, body: unknown): GuardedResponse {
  return {
    status,
    headers: new Headers({ "content-type": "application/json" }),
    text: JSON.stringify(body),
    truncated: false,
    finalUrl: "https://registry.example/",
    latencyMs: 5,
  };
}

const leftPadNpmBody = {
  name: "left-pad",
  "dist-tags": { latest: "1.3.0" },
  versions: {
    "1.3.0": {
      version: "1.3.0",
      description: "String left pad",
      license: "MIT",
      repository: { type: "git", url: "git+https://github.com/left-pad/left-pad.git" },
      dependencies: {},
    },
  },
  time: { "1.3.0": "2018-01-13T02:36:57.885Z" },
};

describe("package_resolver (npm)", () => {
  it("resolves a normal npm package", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(200, leftPadNpmBody);
    const r = await resolvePackage("left-pad", "npm", fetchImpl);
    expect(r).toEqual({
      canonical_repo: "https://github.com/left-pad/left-pad",
      latest_version: "1.3.0",
      license: "MIT",
      description: "String left pad",
      dependencies: {},
      published_at: "2018-01-13T02:36:57.885Z",
    });
  });

  it("surfaces deprecated flag when present", async () => {
    const body = {
      ...leftPadNpmBody,
      versions: {
        "1.3.0": { ...leftPadNpmBody.versions["1.3.0"], deprecated: "use core-js instead" },
      },
    };
    const fetchImpl: FetchFn = async () => jsonResponse(200, body);
    const r = await resolvePackage("left-pad", "npm", fetchImpl);
    expect(r.deprecated).toBe("use core-js instead");
  });

  it("throws a 422 for an unknown npm package", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(404, { error: "Not found" });
    await expect(resolvePackage("definitely-not-a-real-package-xyz", "npm", fetchImpl)).rejects.toMatchObject({
      status: 422,
    });
  });

  it("normalizes a git+ssh repository URL to canonical https", async () => {
    const body = {
      ...leftPadNpmBody,
      versions: {
        "1.3.0": {
          ...leftPadNpmBody.versions["1.3.0"],
          repository: { type: "git", url: "git+ssh://git@github.com/stevemao/left-pad.git" },
        },
      },
    };
    const fetchImpl: FetchFn = async () => jsonResponse(200, body);
    const r = await resolvePackage("left-pad", "npm", fetchImpl);
    expect(r.canonical_repo).toBe("https://github.com/stevemao/left-pad");
  });

  it("passes through real dependency ranges", async () => {
    const body = {
      ...leftPadNpmBody,
      versions: { "1.3.0": { ...leftPadNpmBody.versions["1.3.0"], dependencies: { lodash: "^4.0.0" } } },
    };
    const fetchImpl: FetchFn = async () => jsonResponse(200, body);
    const r = await resolvePackage("left-pad", "npm", fetchImpl);
    expect(r.dependencies).toEqual({ lodash: "^4.0.0" });
  });
});

const requestsPypiBody = {
  info: {
    name: "requests",
    version: "2.31.0",
    license: "Apache-2.0",
    summary: "Python HTTP for Humans.",
    project_urls: { Repository: "https://github.com/psf/requests" },
    requires_dist: ["charset-normalizer (<4,>=2)", "idna (<4,>=2.5)"],
  },
  releases: { "2.31.0": [{ upload_time_iso_8601: "2023-05-22T15:12:41.567623Z", yanked: false }] },
};

describe("package_resolver (pypi)", () => {
  it("resolves a normal pypi package", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(200, requestsPypiBody);
    const r = await resolvePackage("requests", "pypi", fetchImpl);
    expect(r).toEqual({
      canonical_repo: "https://github.com/psf/requests",
      latest_version: "2.31.0",
      license: "Apache-2.0",
      description: "Python HTTP for Humans.",
      dependencies: ["charset-normalizer (<4,>=2)", "idna (<4,>=2.5)"],
      published_at: "2023-05-22T15:12:41.567623Z",
    });
  });

  it("flags deprecated when all release files are yanked", async () => {
    const body = {
      ...requestsPypiBody,
      releases: { "2.31.0": [{ upload_time_iso_8601: "2023-05-22T15:12:41.567623Z", yanked: true }] },
    };
    const fetchImpl: FetchFn = async () => jsonResponse(200, body);
    const r = await resolvePackage("requests", "pypi", fetchImpl);
    expect(r.deprecated).toMatch(/yanked/);
  });

  it("throws a 422 for an unknown pypi package", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(404, { message: "Not Found" });
    await expect(resolvePackage("not-a-real-pypi-pkg-xyz", "pypi", fetchImpl)).rejects.toMatchObject({
      status: 422,
    });
  });
});

describe("package_resolver handler validation", () => {
  it("rejects a missing name", async () => {
    await expect(package_resolver.handler({ ecosystem: "npm" } as any, env)).rejects.toThrow();
  });

  it("rejects an invalid ecosystem", async () => {
    await expect(package_resolver.handler({ name: "x", ecosystem: "cargo" } as any, env)).rejects.toMatchObject({
      status: 422,
    });
  });

  it("example matches a mocked registry response shaped like the documented example", async () => {
    const realLeftPadBody = {
      name: "left-pad",
      "dist-tags": { latest: "1.3.0" },
      versions: {
        "1.3.0": {
          version: "1.3.0",
          description: "String left pad",
          license: "WTFPL",
          repository: { type: "git", url: "git+ssh://git@github.com/stevemao/left-pad.git" },
          dependencies: {},
          deprecated: "use String.prototype.padStart()",
        },
      },
      time: { "1.3.0": "2018-04-09T01:10:45.796Z" },
    };
    const fetchImpl: FetchFn = async () => jsonResponse(200, realLeftPadBody);
    const input = package_resolver.example.input as { name: string; ecosystem: "npm" | "pypi" };
    const r = await resolvePackage(input.name, input.ecosystem, fetchImpl);
    expect(r).toEqual(package_resolver.example.output);
  });

  it("determinism: same mocked input twice gives identical output", async () => {
    const fetchImpl: FetchFn = async () => jsonResponse(200, leftPadNpmBody);
    const a = await resolvePackage("left-pad", "npm", fetchImpl);
    const b = await resolvePackage("left-pad", "npm", fetchImpl);
    expect(a).toEqual(b);
  });
});
