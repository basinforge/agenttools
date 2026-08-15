import { Tool } from "../lib/types";
import { json_validate_repair } from "./json_validate_repair";
import { json_diff_patch } from "./json_diff_patch";
import { json_query } from "./json_query";
import { schema_infer } from "./schema_infer";
import { csv_json_normalize } from "./csv_json_normalize";
import { payload_sign_verify } from "./payload_sign_verify";
import { file_material_diff } from "./file_material_diff";
import { record_validate } from "./record_validate";

/**
 * The tool registry. Adding a tool to the suite = one new file in src/tools/
 * + one import + one entry here. Everything else (HTTP route, MCP tool,
 * catalog entry, pricing) is generated from this list.
 */
export const tools: Tool[] = [
  json_validate_repair,
  json_diff_patch,
  json_query,
  schema_infer,
  csv_json_normalize,
  payload_sign_verify,
  file_material_diff,
  record_validate,
];

export const toolByName = new Map(tools.map((t) => [t.name, t]));
