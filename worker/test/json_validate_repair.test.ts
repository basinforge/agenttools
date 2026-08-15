import { describe, it, expect } from "vitest";
import { json_validate_repair } from "../src/tools/json_validate_repair";
import { handleMcp } from "../src/lib/mcp";
import { ToolError, Env } from "../src/lib/types";

const env = {} as Env; // handler is pure; env unused by this tool

describe("json_validate_repair", () => {
  it("passes through valid JSON without repair", async () => {
    const r: any = await json_validate_repair.handler(
      { json_string: '{"a": 1}' },
      env
    );
    expect(r).toEqual({ valid: true, repaired: false, data: { a: 1 }, errors: [] });
  });

  it("repairs malformed JSON (single quotes, trailing comma, bare keys)", async () => {
    const r: any = await json_validate_repair.handler(
      { json_string: "{name: 'Ada', age: 36,}" },
      env
    );
    expect(r.repaired).toBe(true);
    expect(r.data).toEqual({ name: "Ada", age: 36 });
  });

  it("validates against a schema and reports errors with paths", async () => {
    const r: any = await json_validate_repair.handler(
      {
        json_string: '{"age": "not a number"}',
        schema: {
          type: "object",
          properties: { age: { type: "number" } },
          required: ["age"],
        },
      },
      env
    );
    expect(r.valid).toBe(false);
    expect(JSON.stringify(r.errors)).toContain("/age");
  });

  it("example in the registry actually works as documented", async () => {
    const r = await json_validate_repair.handler(
      json_validate_repair.example.input as any,
      env
    );
    expect(r).toEqual(json_validate_repair.example.output);
  });

  it("repairs bare text into a JSON string value (permissive contract)", async () => {
    const r: any = await json_validate_repair.handler({ json_string: "hello world" }, env);
    expect(r.repaired).toBe(true);
    expect(typeof r.data).toBe("string");
  });

  it("rejects empty input", async () => {
    await expect(
      json_validate_repair.handler({ json_string: "" }, env)
    ).rejects.toThrowError(/non-empty/);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { json_string: "[1, 2, 3,]" };
    const a = await json_validate_repair.handler(input, env);
    const b = await json_validate_repair.handler(input, env);
    expect(a).toEqual(b);
  });
});

describe("mcp server", () => {
  it("initialize / tools list / tools call round-trip", async () => {
    const init: any = await handleMcp(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      env
    );
    expect(init.result.serverInfo.name).toBe("agenttools");

    const list: any = await handleMcp(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      env
    );
    expect(list.result.tools.map((t: any) => t.name)).toContain(
      "json_validate_repair"
    );

    const call: any = await handleMcp(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "json_validate_repair",
          arguments: { json_string: "{a: 1,}" },
        },
      },
      env
    );
    expect(call.result.isError).toBe(false);
    expect(JSON.parse(call.result.content[0].text).data).toEqual({ a: 1 });
  });

  it("bad tool name returns a JSON-RPC error, tool failure returns isError", async () => {
    const bad: any = await handleMcp(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "nope" } },
      env
    );
    expect(bad.error.code).toBe(-32602);

    const fail: any = await handleMcp(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "json_validate_repair", arguments: { json_string: "" } },
      },
      env
    );
    expect(fail.result.isError).toBe(true);
  });
});
