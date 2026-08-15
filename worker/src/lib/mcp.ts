import { Env, ToolError } from "./types";
import { tools, toolByName } from "../tools";

/**
 * Minimal stateless MCP server (Streamable HTTP transport, JSON responses).
 * Implements exactly what tool-calling clients need: initialize, tools/list,
 * tools/call, ping. No SDK dependency — the protocol surface we need is tiny
 * and this keeps the Worker lean.
 */

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: any;
}

const PROTOCOL_VERSION = "2025-06-18";

export async function handleMcp(body: JsonRpcRequest, env: Env): Promise<object | null> {
  // Notifications (no id) get no response body.
  if (body.id === undefined || body.id === null) return null;

  const reply = (result: object) => ({ jsonrpc: "2.0", id: body.id, result });
  const error = (code: number, message: string) => ({
    jsonrpc: "2.0",
    id: body.id,
    error: { code, message },
  });

  switch (body.method) {
    case "initialize":
      return reply({
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "agenttools", version: "0.1.0" },
      });

    case "ping":
      return reply({});

    case "tools/list":
      return reply({
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });

    case "tools/call": {
      const tool = toolByName.get(body.params?.name);
      if (!tool) return error(-32602, `unknown tool: ${body.params?.name}`);
      try {
        const result = await tool.handler(body.params?.arguments ?? {}, env);
        return reply({
          content: [{ type: "text", text: JSON.stringify(result) }],
          isError: false,
        });
      } catch (e) {
        const msg = e instanceof ToolError ? e.message : "internal error";
        return reply({
          content: [{ type: "text", text: JSON.stringify({ error: msg }) }],
          isError: true,
        });
      }
    }

    default:
      return error(-32601, `method not found: ${body.method}`);
  }
}
