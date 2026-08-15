import { describe, it, expect } from "vitest";
import { openapi_breaking_diff } from "../src/tools/openapi_breaking_diff";
import { Env } from "../src/lib/types";

const env = {} as Env;

function specWith(paths: any) {
  return { openapi: "3.0.0", info: { title: "t", version: "1" }, paths };
}

describe("openapi_breaking_diff", () => {
  it("detects a removed path", async () => {
    const oldSpec = specWith({ "/a": { get: {} }, "/b": { get: {} } });
    const newSpec = specWith({ "/a": { get: {} } });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toContainEqual({
      type: "removed_path",
      path: "/b",
      detail: "path '/b' removed",
    });
  });

  it("detects a removed operation", async () => {
    const oldSpec = specWith({ "/a": { get: {}, post: {} } });
    const newSpec = specWith({ "/a": { get: {} } });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toContainEqual({
      type: "removed_operation",
      path: "/a#post",
      detail: "operation POST /a removed",
    });
  });

  it("does NOT flag a newly added optional path or operation", async () => {
    const oldSpec = specWith({ "/a": { get: {} } });
    const newSpec = specWith({ "/a": { get: {} }, "/c": { get: {} } });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toEqual([]);
  });

  it("detects a removed parameter and a newly-required parameter", async () => {
    const oldSpec = specWith({
      "/a": {
        get: {
          parameters: [
            { name: "q", in: "query", required: false, schema: { type: "string" } },
            { name: "limit", in: "query", required: false, schema: { type: "number" } },
          ],
        },
      },
    });
    const newSpec = specWith({
      "/a": {
        get: {
          parameters: [{ name: "limit", in: "query", required: true, schema: { type: "number" } }],
        },
      },
    });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toContainEqual({
      type: "removed_parameter",
      path: "/a#get#query:q",
      detail: "parameter 'q' (in query) was removed",
    });
    expect(r.breaking_changes).toContainEqual({
      type: "newly_required_parameter",
      path: "/a#get#query:limit",
      detail: "parameter 'limit' (in query) became required",
    });
  });

  it("detects a new required parameter added", async () => {
    const oldSpec = specWith({ "/a": { get: { parameters: [] } } });
    const newSpec = specWith({
      "/a": { get: { parameters: [{ name: "token", in: "header", required: true }] } },
    });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toContainEqual({
      type: "newly_required_parameter",
      path: "/a#get#header:token",
      detail: "new required parameter 'token' (in header) added",
    });
  });

  it("does NOT flag a new optional parameter", async () => {
    const oldSpec = specWith({ "/a": { get: { parameters: [] } } });
    const newSpec = specWith({
      "/a": { get: { parameters: [{ name: "debug", in: "query", required: false }] } },
    });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toEqual([]);
  });

  it("detects parameter type change", async () => {
    const oldSpec = specWith({
      "/a": { get: { parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }] } },
    });
    const newSpec = specWith({
      "/a": { get: { parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }] } },
    });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toContainEqual({
      type: "parameter_type_changed",
      path: "/a#get#path:id",
      detail: "parameter 'id' type changed from 'string' to 'integer'",
    });
  });

  it("detects removed request property and newly-required request property", async () => {
    const reqSchema = (props: any, required?: string[]) => ({
      type: "object",
      properties: props,
      ...(required ? { required } : {}),
    });
    const oldSpec = specWith({
      "/a": {
        post: {
          requestBody: {
            content: { "application/json": { schema: reqSchema({ name: { type: "string" }, age: { type: "number" } }) } },
          },
        },
      },
    });
    const newSpec = specWith({
      "/a": {
        post: {
          requestBody: {
            content: {
              "application/json": { schema: reqSchema({ name: { type: "string" } }, ["name"]) },
            },
          },
        },
      },
    });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toContainEqual({
      type: "removed_request_property",
      path: "/a#post.requestBody.age",
      detail: "property 'age' removed",
    });
    expect(r.breaking_changes).toContainEqual({
      type: "newly_required_request_property",
      path: "/a#post.requestBody.name",
      detail: "request property 'name' became required",
    });
  });

  it("detects removed enum value", async () => {
    const oldSpec = specWith({
      "/a": {
        get: {
          parameters: [
            { name: "status", in: "query", schema: { type: "string", enum: ["a", "b", "c"] } },
          ],
        },
      },
    });
    const newSpec = specWith({
      "/a": {
        get: { parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["a", "b"] } }] },
      },
    });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toContainEqual({
      type: "removed_enum_value",
      path: "/a#get#query:status",
      detail: 'enum value "c" removed',
    });
  });

  it("does NOT flag a widened enum", async () => {
    const oldSpec = specWith({
      "/a": { get: { parameters: [{ name: "s", in: "query", schema: { type: "string", enum: ["a"] } }] } },
    });
    const newSpec = specWith({
      "/a": {
        get: { parameters: [{ name: "s", in: "query", schema: { type: "string", enum: ["a", "b"] } }] },
      },
    });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toEqual([]);
  });

  it("detects response schema property type change", async () => {
    const oldSpec = specWith({
      "/a": {
        get: {
          responses: {
            "200": {
              content: {
                "application/json": { schema: { type: "object", properties: { id: { type: "string" } } } },
              },
            },
          },
        },
      },
    });
    const newSpec = specWith({
      "/a": {
        get: {
          responses: {
            "200": {
              content: {
                "application/json": { schema: { type: "object", properties: { id: { type: "integer" } } } },
              },
            },
          },
        },
      },
    });
    const r: any = await openapi_breaking_diff.handler({ old_spec: oldSpec, new_spec: newSpec }, env);
    expect(r.breaking_changes).toContainEqual({
      type: "response_property_type_changed",
      path: "/a#get.responses.200.id",
      detail: "property 'id' type changed from 'string' to 'integer'",
    });
  });

  it("rejects non-object specs", async () => {
    await expect(
      openapi_breaking_diff.handler({ old_spec: "nope" as any, new_spec: {} }, env)
    ).rejects.toThrow();
  });

  it("example in the registry actually works as documented", async () => {
    const r = await openapi_breaking_diff.handler(openapi_breaking_diff.example.input as any, env);
    expect(r).toEqual(openapi_breaking_diff.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = {
      old_spec: specWith({ "/a": { get: { parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }] } } }),
      new_spec: specWith({ "/a": {} }),
    };
    const a = await openapi_breaking_diff.handler(input, env);
    const b = await openapi_breaking_diff.handler(input, env);
    expect(a).toEqual(b);
  });
});
