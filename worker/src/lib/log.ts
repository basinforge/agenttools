import { Env } from "./types";

export interface CallLog {
  tool: string;
  caller: string;
  paid: boolean;
  success: boolean;
  status: number;
  latency_ms: number;
  is_self: boolean;
}

/** Fire-and-forget D1 insert; a logging failure must never fail a paid call. */
export async function logCall(env: Env, log: CallLog): Promise<void> {
  try {
    await env.DB.prepare(
      "INSERT INTO calls (tool, caller, paid, success, status, latency_ms, is_self) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        log.tool,
        log.caller,
        log.paid ? 1 : 0,
        log.success ? 1 : 0,
        log.status,
        log.latency_ms,
        log.is_self ? 1 : 0
      )
      .run();
  } catch (e) {
    console.error("logCall failed:", e);
  }
}

/** Count a caller's calls today (UTC) for free-tier quota enforcement. */
export async function callsToday(env: Env, caller: string): Promise<number> {
  try {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM calls WHERE caller = ? AND ts >= strftime('%Y-%m-%dT00:00:00Z','now')"
    )
      .bind(caller)
      .first<{ n: number }>();
    return row?.n ?? 0;
  } catch {
    // If the quota check itself fails, do not block the caller.
    return 0;
  }
}
