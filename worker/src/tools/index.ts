import { Tool } from "../lib/types";
import { json_validate_repair } from "./json_validate_repair";
import { payload_sign_verify } from "./payload_sign_verify";
import { file_material_diff } from "./file_material_diff";
import { record_validate } from "./record_validate";
import { regex_test_explain } from "./regex_test_explain";
import { openapi_breaking_diff } from "./openapi_breaking_diff";
import { api_endpoint_probe } from "./api_endpoint_probe";
import { package_resolver } from "./package_resolver";
import { vuln_lookup } from "./vuln_lookup";
import { sql_validate_against_schema } from "./sql_validate_against_schema";

/**
 * The tool registry. Adding a tool to the suite = one new file in src/tools/
 * + one import + one entry here. Everything else (HTTP route, MCP tool,
 * catalog entry, pricing) is generated from this list.
 */
export const tools: Tool[] = [
  json_validate_repair,
  payload_sign_verify,
  file_material_diff,
  record_validate,
  regex_test_explain,
  openapi_breaking_diff,
  api_endpoint_probe,
  package_resolver,
  vuln_lookup,
  sql_validate_against_schema,
];

export const toolByName = new Map(tools.map((t) => [t.name, t]));
