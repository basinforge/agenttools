import { Context } from "hono";
import { Env } from "./types";

export interface CallerInfo {
  /** "key:<prefix>" | "wallet:<0x…>" | "anon:<ip>" */
  id: string;
  /** true when a valid free-tier API key was presented */
  freeTier: boolean;
  /** true when caller id is one of our own (test traffic; excluded from metrics) */
  isSelf: boolean;
}

/** Self-marker: test keys start with this prefix; see MANUAL-STEPS.md. */
const SELF_KEY_PREFIX = "self_";

export function identifyCaller(c: Context<{ Bindings: Env }>): CallerInfo {
  const apiKey = c.req.header("x-api-key") ?? "";
  const validKeys = (c.env.FREE_API_KEYS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);

  if (apiKey && validKeys.includes(apiKey)) {
    return {
      id: `key:${apiKey.slice(0, 8)}`,
      freeTier: true,
      isSelf: apiKey.startsWith(SELF_KEY_PREFIX),
    };
  }

  // Paid path: x402 payment header carries the payer's wallet address.
  const payment = c.req.header("x-payment");
  if (payment) {
    try {
      const decoded = JSON.parse(atob(payment));
      const from =
        decoded?.payload?.authorization?.from ?? decoded?.payload?.from ?? null;
      if (typeof from === "string" && from.length > 0) {
        return { id: `wallet:${from}`, freeTier: false, isSelf: false };
      }
    } catch {
      // fall through to anon
    }
  }

  const ip = c.req.header("cf-connecting-ip") ?? "unknown";
  return { id: `anon:${ip}`, freeTier: false, isSelf: false };
}
