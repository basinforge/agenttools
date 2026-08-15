import { Tool } from "../lib/types";
import { json_validate_repair } from "./json_validate_repair";

/**
 * The tool registry. Adding a tool to the suite = one new file in src/tools/
 * + one import + one entry here. Everything else (HTTP route, MCP tool,
 * catalog entry, pricing) is generated from this list.
 */
export const tools: Tool[] = [json_validate_repair];

export const toolByName = new Map(tools.map((t) => [t.name, t]));
