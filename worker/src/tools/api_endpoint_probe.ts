import { Tool, ToolError } from "../lib/types";
import { guardedFetch, validateUrl, GuardedResponse } from "../lib/fetch_guard";

/**
 * Probe an API endpoint: reachability, latency, content-type, CORS headers,
 * auth-challenge scheme (from WWW-Authenticate on a 401), and the redirect
 * chain followed manually (never auto-followed) up to 5 hops. Never sends a
 * request body; only GET/HEAD/OPTIONS are allowed. Uses guardedFetch for every
 * outbound call (http/https only, private/loopback hosts blocked, 5s timeout
 * per hop, 2MB response cap).
 */

const MAX_REDIRECTS = 5;
const ALLOWED_METHODS = ["GET", "HEAD", "OPTIONS"];

export type FetchFn = (url: string, init?: RequestInit) => Promise<GuardedResponse>;

interface RedirectHop {
  status: number;
  location: string;
}

interface ProbeResult {
  alive: boolean;
  status: number | null;
  latency_ms: number;
  content_type: string | null;
  cors: { allow_origin: string | null; allow_methods: string | null; allow_headers: string | null };
  auth_challenge: { scheme: string; realm: string | null } | null;
  redirect_chain: RedirectHop[];
  server_header: string | null;
}

function parseAuthChallenge(header: string | null): { scheme: string; realm: string | null } | null {
  if (!header) return null;
  const schemeMatch = header.match(/^\s*([A-Za-z0-9_-]+)/);
  if (!schemeMatch) return null;
  const scheme = schemeMatch[1];
  const realmMatch = header.match(/realm="([^"]*)"/i);
  return { scheme, realm: realmMatch ? realmMatch[1] : null };
}

export async function probeEndpoint(
  url: string,
  method: string,
  fetchImpl: FetchFn = guardedFetch
): Promise<ProbeResult> {
  validateUrl(url); // surfaces bad-URL / private-host errors before we spend a fetch

  let currentUrl = url;
  const redirect_chain: RedirectHop[] = [];
  let totalLatency = 0;
  let res: GuardedResponse | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let attempt: GuardedResponse;
    try {
      attempt = await fetchImpl(currentUrl, { method, redirect: "manual" });
    } catch (e) {
      // Network-level failure (timeout, DNS, connection refused): the endpoint
      // simply isn't alive, not a caller-input error.
      return {
        alive: false,
        status: null,
        latency_ms: totalLatency,
        content_type: null,
        cors: { allow_origin: null, allow_methods: null, allow_headers: null },
        auth_challenge: null,
        redirect_chain,
        server_header: null,
      };
    }
    totalLatency += attempt.latencyMs;
    res = attempt;

    if (attempt.status >= 300 && attempt.status < 400) {
      const location = attempt.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) break;
      redirect_chain.push({ status: attempt.status, location });
      try {
        currentUrl = new URL(location, currentUrl).toString();
        validateUrl(currentUrl);
      } catch {
        break; // redirected to a disallowed/invalid host: stop, report what we have
      }
      continue;
    }
    break;
  }

  if (!res) {
    return {
      alive: false,
      status: null,
      latency_ms: totalLatency,
      content_type: null,
      cors: { allow_origin: null, allow_methods: null, allow_headers: null },
      auth_challenge: null,
      redirect_chain,
      server_header: null,
    };
  }

  return {
    alive: true,
    status: res.status,
    latency_ms: totalLatency,
    content_type: res.headers.get("content-type"),
    cors: {
      allow_origin: res.headers.get("access-control-allow-origin"),
      allow_methods: res.headers.get("access-control-allow-methods"),
      allow_headers: res.headers.get("access-control-allow-headers"),
    },
    auth_challenge: res.status === 401 ? parseAuthChallenge(res.headers.get("www-authenticate")) : null,
    redirect_chain,
    server_header: res.headers.get("server"),
  };
}

export const api_endpoint_probe: Tool = {
  name: "api_endpoint_probe",
  description:
    "Probe an HTTP(S) endpoint without sending a request body and report whether " +
    "it's alive. Input: {url: string, method?: 'GET'|'HEAD'|'OPTIONS' (default " +
    "'GET')}. Any other method is rejected with a 422. Output: {alive, status, " +
    "latency_ms, content_type, cors: {allow_origin, allow_methods, " +
    "allow_headers}, auth_challenge: {scheme, realm}|null (parsed from " +
    "WWW-Authenticate when status is 401), redirect_chain: [{status, " +
    "location}] (redirects are followed manually, max 5 hops, never " +
    "auto-followed), server_header}. On a network-level failure (timeout, DNS, " +
    "connection refused) returns {alive: false, status: null, ...} rather than " +
    "throwing. Blocks private/loopback/link-local hosts and non-http(s) " +
    "schemes. Use this before wiring an agent to call an unfamiliar API.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "The endpoint URL to probe. http/https only." },
      method: { type: "string", enum: ["GET", "HEAD", "OPTIONS"], description: "Defaults to GET." },
    },
    required: ["url"],
  },
  example: {
    input: { url: "https://api.example.com/v1/status", method: "GET" },
    output: {
      alive: true,
      status: 200,
      latency_ms: 12,
      content_type: "application/json",
      cors: { allow_origin: "*", allow_methods: null, allow_headers: null },
      auth_challenge: null,
      redirect_chain: [],
      server_header: "cloudflare",
    },
  },
  async handler(input: { url: string; method?: string }) {
    if (typeof input.url !== "string" || input.url.length === 0) {
      throw new ToolError("url must be a non-empty string");
    }
    if (input.url.length > 8000) {
      throw new ToolError("url exceeds 8000 char limit", 413);
    }
    const method = (input.method ?? "GET").toUpperCase();
    if (!ALLOWED_METHODS.includes(method)) {
      throw new ToolError(`method must be one of ${ALLOWED_METHODS.join(", ")}; no request bodies are sent`, 422);
    }
    return probeEndpoint(input.url, method);
  },
};
