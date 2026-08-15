import { Tool, ToolError, Env } from "../lib/types";
import { guardedFetch } from "../lib/fetch_guard";

/**
 * url_alive — the "boring primitive" bet: is this URL reachable right now?
 * HEAD first, falling back to GET on 405/501. Manual redirect following (max
 * 5 hops) so the full chain can be reported.
 */

const MAX_HOPS = 5;

async function fetchChain(url: string, method: "HEAD" | "GET") {
  const chain: string[] = [];
  let current = url;
  let res = await guardedFetch(current, { method, redirect: "manual" });
  while ([301, 302, 303, 307, 308].includes(res.status) && chain.length < MAX_HOPS) {
    const loc = res.headers.get("location");
    if (!loc) break;
    chain.push(current);
    current = new URL(loc, current).toString();
    res = await guardedFetch(current, { method, redirect: "manual" });
  }
  return { res, chain, finalUrl: current };
}

export const url_alive: Tool = {
  name: "url_alive",
  description:
    "Check whether a URL is currently reachable. Input: {url}. Sends an HTTP HEAD " +
    "request (falling back to GET if the server replies 405 Method Not Allowed or " +
    "501 Not Implemented), following up to 5 redirect hops manually. Output: {alive " +
    "(final status is 2xx or 3xx), status (final HTTP status code), redirect_chain " +
    "(URLs visited before the final one), final_url, latency_ms, content_type, " +
    "content_length? (from the Content-Length header, if present)}. Deterministic " +
    "given a fixed server response; no LLM. Use this before spending a paid call on a " +
    "URL that might be dead.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "URL to check (http/https only)." },
    },
    required: ["url"],
  },
  example: {
    input: { url: "https://example.com/" },
    output: {
      alive: true,
      status: 200,
      redirect_chain: [],
      final_url: "https://example.com/",
      content_type: "text/html",
    },
  },
  async handler(input: { url: string }, _env: Env) {
    if (typeof input.url !== "string" || input.url.length === 0) {
      throw new ToolError("url must be a non-empty string");
    }

    const started = Date.now();
    let { res, chain, finalUrl } = await fetchChain(input.url, "HEAD");
    if (res.status === 405 || res.status === 501) {
      ({ res, chain, finalUrl } = await fetchChain(input.url, "GET"));
    }
    const latency_ms = Date.now() - started;

    const alive = res.status >= 200 && res.status < 400;
    const contentType = res.headers.get("content-type");
    const contentLengthHeader = res.headers.get("content-length");

    const result: Record<string, unknown> = {
      alive,
      status: res.status,
      redirect_chain: chain,
      final_url: finalUrl,
      latency_ms,
      content_type: contentType,
    };
    if (contentLengthHeader !== null && /^\d+$/.test(contentLengthHeader)) {
      result.content_length = parseInt(contentLengthHeader, 10);
    }
    return result;
  },
};
