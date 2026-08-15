import { Tool } from "../lib/types";
import { json_validate_repair } from "./json_validate_repair";
import { json_diff_patch } from "./json_diff_patch";
import { json_query } from "./json_query";
import { schema_infer } from "./schema_infer";
import { csv_json_normalize } from "./csv_json_normalize";
import { api_endpoint_probe } from "./api_endpoint_probe";
import { openapi_breaking_diff } from "./openapi_breaking_diff";
import { package_resolver } from "./package_resolver";
import { vuln_lookup } from "./vuln_lookup";
import { regex_test_explain } from "./regex_test_explain";
import { sql_validate_against_schema } from "./sql_validate_against_schema";
import { unit_normalize } from "./unit_normalize";
import { date_normalize } from "./date_normalize";
import { phone_normalize } from "./phone_normalize";
import { currency_convert_historical } from "./currency_convert_historical";
import { number_range_check } from "./number_range_check";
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
  json_diff_patch,
  json_query,
  schema_infer,
  csv_json_normalize,
  api_endpoint_probe,
  openapi_breaking_diff,
  package_resolver,
  vuln_lookup,
  regex_test_explain,
  sql_validate_against_schema,
  unit_normalize,
  date_normalize,
  phone_normalize,
  currency_convert_historical,
  number_range_check,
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
