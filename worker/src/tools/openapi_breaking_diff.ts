import { Tool, ToolError } from "../lib/types";

/**
 * Compare two OpenAPI 3.x documents (already-parsed JSON objects, not YAML) and
 * report ONLY breaking changes from old -> new. Non-breaking additions (new
 * optional paths/params/properties, widened enums, relaxed required-ness) are
 * intentionally excluded. Pure compute, deterministic, no network, no $ref
 * resolution (specs must already be self-contained JSON at the property level
 * this tool inspects).
 */

const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

export interface Diff {
  type: string;
  path: string;
  detail: string;
}

interface OpenApiSpec {
  paths?: Record<string, Record<string, any>>;
}

function isPlainObject(v: unknown): v is Record<string, any> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function paramKey(p: any): string {
  return `${p?.in ?? "?"}:${p?.name ?? "?"}`;
}

function schemaType(schema: any): string | undefined {
  if (!isPlainObject(schema)) return undefined;
  return typeof schema.type === "string" ? schema.type : undefined;
}

function schemaEnum(schema: any): unknown[] | undefined {
  if (!isPlainObject(schema)) return undefined;
  return Array.isArray(schema.enum) ? schema.enum : undefined;
}

/** First available media-type schema in a requestBody or response object. */
function contentSchema(container: any): any {
  const content = container?.content;
  if (!isPlainObject(content)) return undefined;
  const mediaType = content["application/json"] ?? Object.values(content)[0];
  return isPlainObject(mediaType) ? mediaType.schema : undefined;
}

function diffParameters(basePath: string, oldOp: any, newOp: any, diffs: Diff[]) {
  const oldParams: any[] = Array.isArray(oldOp.parameters) ? oldOp.parameters : [];
  const newParams: any[] = Array.isArray(newOp.parameters) ? newOp.parameters : [];
  const oldMap = new Map(oldParams.map((p) => [paramKey(p), p]));
  const newMap = new Map(newParams.map((p) => [paramKey(p), p]));

  for (const [key, oldParam] of oldMap) {
    const newParam = newMap.get(key);
    if (!newParam) {
      diffs.push({
        type: "removed_parameter",
        path: `${basePath}#${key}`,
        detail: `parameter '${oldParam.name}' (in ${oldParam.in}) was removed`,
      });
      continue;
    }
    const wasRequired = oldParam.required === true;
    const isRequired = newParam.required === true;
    if (!wasRequired && isRequired) {
      diffs.push({
        type: "newly_required_parameter",
        path: `${basePath}#${key}`,
        detail: `parameter '${newParam.name}' (in ${newParam.in}) became required`,
      });
    }
    const oldType = schemaType(oldParam.schema);
    const newType = schemaType(newParam.schema);
    if (oldType && newType && oldType !== newType) {
      diffs.push({
        type: "parameter_type_changed",
        path: `${basePath}#${key}`,
        detail: `parameter '${newParam.name}' type changed from '${oldType}' to '${newType}'`,
      });
    }
    diffEnum(`${basePath}#${key}`, oldParam.schema, newParam.schema, diffs);
  }

  for (const [key, newParam] of newMap) {
    if (!oldMap.has(key) && newParam.required === true) {
      diffs.push({
        type: "newly_required_parameter",
        path: `${basePath}#${key}`,
        detail: `new required parameter '${newParam.name}' (in ${newParam.in}) added`,
      });
    }
  }
}

function diffEnum(path: string, oldSchema: any, newSchema: any, diffs: Diff[]) {
  const oldEnum = schemaEnum(oldSchema);
  const newEnum = schemaEnum(newSchema);
  if (!oldEnum) return;
  const newSet = new Set((newEnum ?? []).map((v) => JSON.stringify(v)));
  for (const v of oldEnum) {
    if (!newSet.has(JSON.stringify(v))) {
      diffs.push({
        type: "removed_enum_value",
        path,
        detail: `enum value ${JSON.stringify(v)} removed`,
      });
    }
  }
}

function diffProperties(
  path: string,
  oldSchema: any,
  newSchema: any,
  removedType: string,
  changedType: string,
  diffs: Diff[]
) {
  if (!isPlainObject(oldSchema) || !isPlainObject(oldSchema.properties)) return;
  const oldProps = oldSchema.properties;
  const newProps = isPlainObject(newSchema?.properties) ? newSchema.properties : {};
  for (const [name, oldProp] of Object.entries<any>(oldProps)) {
    const propPath = `${path}.${name}`;
    if (!(name in newProps)) {
      diffs.push({ type: removedType, path: propPath, detail: `property '${name}' removed` });
      continue;
    }
    const newProp = newProps[name];
    const oldType = schemaType(oldProp);
    const newType = schemaType(newProp);
    if (oldType && newType && oldType !== newType) {
      diffs.push({
        type: changedType,
        path: propPath,
        detail: `property '${name}' type changed from '${oldType}' to '${newType}'`,
      });
    }
    diffEnum(propPath, oldProp, newProp, diffs);
  }
}

function diffRequestBodyRequired(path: string, oldSchema: any, newSchema: any, diffs: Diff[]) {
  const oldRequired: string[] = Array.isArray(oldSchema?.required) ? oldSchema.required : [];
  const newRequired: string[] = Array.isArray(newSchema?.required) ? newSchema.required : [];
  const oldSet = new Set(oldRequired);
  for (const name of newRequired) {
    if (!oldSet.has(name)) {
      diffs.push({
        type: "newly_required_request_property",
        path: `${path}.${name}`,
        detail: `request property '${name}' became required`,
      });
    }
  }
}

function diffOperation(basePath: string, method: string, oldOp: any, newOp: any, diffs: Diff[]) {
  const opPath = `${basePath}#${method}`;
  diffParameters(opPath, oldOp, newOp, diffs);

  const oldReqSchema = contentSchema(oldOp.requestBody);
  const newReqSchema = contentSchema(newOp.requestBody);
  if (oldReqSchema) {
    diffProperties(
      `${opPath}.requestBody`,
      oldReqSchema,
      newReqSchema,
      "removed_request_property",
      "request_property_type_changed",
      diffs
    );
    diffRequestBodyRequired(`${opPath}.requestBody`, oldReqSchema, newReqSchema, diffs);
  }

  const oldResponses = isPlainObject(oldOp.responses) ? oldOp.responses : {};
  const newResponses = isPlainObject(newOp.responses) ? newOp.responses : {};
  for (const [code, oldResponse] of Object.entries<any>(oldResponses)) {
    const newResponse = newResponses[code];
    if (!newResponse) continue; // removed response codes are not treated as breaking here
    const oldRespSchema = contentSchema(oldResponse);
    const newRespSchema = contentSchema(newResponse);
    if (oldRespSchema) {
      diffProperties(
        `${opPath}.responses.${code}`,
        oldRespSchema,
        newRespSchema,
        "removed_response_property",
        "response_property_type_changed",
        diffs
      );
    }
  }
}

export function diffOpenapi(oldSpec: OpenApiSpec, newSpec: OpenApiSpec): Diff[] {
  const diffs: Diff[] = [];
  const oldPaths = isPlainObject(oldSpec.paths) ? oldSpec.paths : {};
  const newPaths = isPlainObject(newSpec.paths) ? newSpec.paths : {};

  for (const [p, oldPathItem] of Object.entries(oldPaths)) {
    if (!(p in newPaths)) {
      diffs.push({ type: "removed_path", path: p, detail: `path '${p}' removed` });
      continue;
    }
    const newPathItem = newPaths[p];
    for (const m of HTTP_METHODS) {
      if (!isPlainObject(oldPathItem) || !oldPathItem[m]) continue;
      if (!isPlainObject(newPathItem) || !newPathItem[m]) {
        diffs.push({
          type: "removed_operation",
          path: `${p}#${m}`,
          detail: `operation ${m.toUpperCase()} ${p} removed`,
        });
        continue;
      }
      diffOperation(p, m, oldPathItem[m], newPathItem[m], diffs);
    }
  }

  diffs.sort((a, b) => {
    if (a.path !== b.path) return a.path < b.path ? -1 : 1;
    if (a.type !== b.type) return a.type < b.type ? -1 : 1;
    return a.detail < b.detail ? -1 : a.detail > b.detail ? 1 : 0;
  });
  return diffs;
}

export const openapi_breaking_diff: Tool = {
  name: "openapi_breaking_diff",
  description:
    "Compare two OpenAPI 3.x documents (parsed JSON objects, not YAML/file paths) " +
    "and report ONLY breaking changes an API consumer would need to react to. " +
    "Input: {old_spec, new_spec} (each a full OpenAPI 3.x document object). " +
    "Output: {breaking_changes: [{type, path, detail}]} sorted deterministically " +
    "by path then type. Detected types: removed_path, removed_operation, " +
    "removed_parameter, newly_required_parameter, parameter_type_changed, " +
    "removed_request_property, request_property_type_changed, " +
    "newly_required_request_property, removed_response_property, " +
    "response_property_type_changed, removed_enum_value. Non-breaking additions " +
    "(new optional fields/params, widened enums) never appear. Does not resolve " +
    "$ref pointers or nested/allOf schemas — compares top-level properties only. " +
    "Pure compute, deterministic, no LLM, no network.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      old_spec: { type: "object", description: "Previous OpenAPI 3.x document as a JSON object." },
      new_spec: { type: "object", description: "New OpenAPI 3.x document as a JSON object." },
    },
    required: ["old_spec", "new_spec"],
  },
  example: {
    input: {
      old_spec: {
        paths: {
          "/users/{id}": {
            get: {
              parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
              responses: {
                "200": {
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        properties: { id: { type: "string" }, email: { type: "string" } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      new_spec: {
        paths: {
          "/users/{id}": {
            get: {
              parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
              responses: {
                "200": {
                  content: {
                    "application/json": {
                      schema: { type: "object", properties: { id: { type: "string" } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    output: {
      breaking_changes: [
        {
          type: "removed_response_property",
          path: "/users/{id}#get.responses.200.email",
          detail: "property 'email' removed",
        },
      ],
    },
  },
  async handler(input: { old_spec: OpenApiSpec; new_spec: OpenApiSpec }) {
    if (!isPlainObject(input.old_spec) || !isPlainObject(input.new_spec)) {
      throw new ToolError("old_spec and new_spec must both be OpenAPI document objects");
    }
    if (JSON.stringify(input).length > 1_000_000) {
      throw new ToolError("input exceeds 1MB limit", 413);
    }
    const breaking_changes = diffOpenapi(input.old_spec, input.new_spec);
    return { breaking_changes };
  },
};
