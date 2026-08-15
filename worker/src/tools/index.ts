import { Tool } from "../lib/types";
import { json_validate_repair } from "./json_validate_repair";
import { payload_sign_verify } from "./payload_sign_verify";
import { file_material_diff } from "./file_material_diff";
import { record_validate } from "./record_validate";
import { citation_verifier } from "./citation_verifier";
import { page_changed_since } from "./page_changed_since";
import { canonical_url_resolve } from "./canonical_url_resolve";
import { html_table_extract } from "./html_table_extract";
import { url_alive } from "./url_alive";
import { robots_llmstxt_check } from "./robots_llmstxt_check";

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
  citation_verifier,
  page_changed_since,
  canonical_url_resolve,
  html_table_extract,
  url_alive,
  robots_llmstxt_check,
];

export const toolByName = new Map(tools.map((t) => [t.name, t]));
