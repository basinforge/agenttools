import { describe, it, expect } from "vitest";
import { validateUrl } from "../src/lib/fetch_guard";
import { ToolError } from "../src/lib/types";

describe("fetch_guard.validateUrl", () => {
  it("allows normal public http/https URLs", () => {
    expect(validateUrl("https://example.com/a?b=1").hostname).toBe("example.com");
    expect(validateUrl("http://api.osv.dev/v1/query").hostname).toBe("api.osv.dev");
  });

  const blocked = [
    "ftp://example.com/file",
    "file:///etc/passwd",
    "http://localhost:8787/",
    "http://sub.localhost/",
    "https://127.0.0.1/",
    "https://10.0.0.5/x",
    "http://172.16.9.1/",
    "http://172.31.255.255/",
    "http://192.168.1.1/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[fe80::1]/",
    "http://[fd00::1]/",
    "http://metadata.internal/",
    "http://user:pass@example.com/",
    "not a url",
  ];
  for (const u of blocked) {
    it(`blocks ${u}`, () => {
      expect(() => validateUrl(u)).toThrowError(ToolError);
    });
  }

  it("allows 172.x outside the private 16-31 range", () => {
    expect(validateUrl("http://172.15.0.1/").hostname).toBe("172.15.0.1");
    expect(validateUrl("http://172.32.0.1/").hostname).toBe("172.32.0.1");
  });
});
