import { ToolError } from "./types";

/**
 * Guarded fetch for tools that retrieve caller-supplied URLs.
 * Enforces the REPLICATION-SPEC rules: http/https only, no private/loopback/
 * link-local hosts, 5s timeout, 2MB response cap. Every outbound-fetch tool
 * MUST use this instead of bare fetch().
 */

const MAX_RESPONSE_BYTES = 2_000_000;
const TIMEOUT_MS = 5_000;

function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  // IPv6 loopback/link-local/unique-local (with or without brackets)
  const bare = h.replace(/^\[|\]$/g, "");
  if (bare === "::1" || bare.startsWith("fe80:") || bare.startsWith("fc") || bare.startsWith("fd")) return true;
  // IPv4 literals
  const m = bare.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a >= 224) return true; // multicast/reserved
  }
  return false;
}

export function validateUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ToolError(`not a valid URL: ${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ToolError("only http and https URLs are allowed");
  }
  if (url.username || url.password) {
    throw new ToolError("URLs with embedded credentials are not allowed");
  }
  if (isPrivateHost(url.hostname)) {
    throw new ToolError("private, loopback, and link-local hosts are not allowed");
  }
  return url;
}

export interface GuardedResponse {
  status: number;
  headers: Headers;
  /** Body text, truncated at 2MB. */
  text: string;
  truncated: boolean;
  finalUrl: string;
  latencyMs: number;
}

export async function guardedFetch(
  raw: string,
  init: RequestInit = {}
): Promise<GuardedResponse> {
  const url = validateUrl(raw);
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      ...init,
      signal: controller.signal,
      redirect: init.redirect ?? "follow",
      headers: {
        "user-agent": "agenttools/0.1 (+https://github.com/pramit/agenttools)",
        ...(init.headers ?? {}),
      },
    });
  } catch (e) {
    clearTimeout(timer);
    if ((e as Error).name === "AbortError") {
      throw new ToolError(`fetch timed out after ${TIMEOUT_MS}ms`, 504);
    }
    throw new ToolError(`fetch failed: ${(e as Error).message}`, 502);
  }
  // A redirect could land on a private host; re-check the final URL.
  if (res.url) {
    try {
      validateUrl(res.url);
    } catch {
      clearTimeout(timer);
      throw new ToolError("URL redirected to a disallowed host", 502);
    }
  }

  const reader = res.body?.getReader();
  let received = 0;
  let truncated = false;
  const chunks: Uint8Array[] = [];
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_RESPONSE_BYTES) {
        truncated = true;
        chunks.push(value.slice(0, value.byteLength - (received - MAX_RESPONSE_BYTES)));
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
  }
  clearTimeout(timer);

  const body = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.byteLength;
  }

  return {
    status: res.status,
    headers: res.headers,
    text: new TextDecoder().decode(body),
    truncated,
    finalUrl: res.url || url.toString(),
    latencyMs: Date.now() - started,
  };
}
