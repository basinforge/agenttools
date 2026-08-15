export interface Env {
  DB: D1Database;
  X402_NETWORK: string;
  FACILITATOR_URL: string;
  FREE_DAILY_QUOTA: string;
  PAY_TO_ADDRESS?: string;
  FREE_API_KEYS?: string;
}

/**
 * One micro-tool. Every tool in the suite is exactly this shape; the HTTP route,
 * MCP tool, catalog entry, and x402 price config are all generated from it.
 */
export interface Tool {
  /** snake_case, stable forever once published (agents hardcode it). */
  name: string;
  /**
   * Written FOR AGENTS: state exactly what it does, input, output, and when to
   * use it. This string is the product's marketing, ranking signal, and manual.
   */
  description: string;
  /** x402 price for anonymous calls, e.g. "$0.001". */
  price: string;
  /** JSON Schema for the request body. Also served to MCP clients. */
  inputSchema: Record<string, unknown>;
  /** Example request body + response, shown in the catalog and docs. */
  example: { input: unknown; output: unknown };
  /**
   * Pure handler: body in, result out. Throw ToolError for user-input problems.
   * Must be deterministic and must not call paid external services.
   */
  handler: (input: any, env: Env) => Promise<unknown>;
}

export class ToolError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
