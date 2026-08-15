import { describe, it, expect } from "vitest";
import { payload_sign_verify } from "../src/tools/payload_sign_verify";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("payload_sign_verify", () => {
  it("signs a payload deterministically", async () => {
    const r: any = await payload_sign_verify.handler(
      { mode: "sign", payload: { a: 1, b: 2 }, secret: "s3cr3t" },
      env
    );
    expect(r.canonical_payload).toBe('{"a":1,"b":2}');
    expect(r.signature).toMatch(/^[0-9a-f]{64}$/);
  });

  it("canonicalizes regardless of key order (same signature)", async () => {
    const r1: any = await payload_sign_verify.handler(
      { mode: "sign", payload: { a: 1, b: 2 }, secret: "s3cr3t" },
      env
    );
    const r2: any = await payload_sign_verify.handler(
      { mode: "sign", payload: { b: 2, a: 1 }, secret: "s3cr3t" },
      env
    );
    expect(r1.signature).toBe(r2.signature);
    expect(r1.canonical_payload).toBe(r2.canonical_payload);
  });

  it("nested objects and arrays canonicalize correctly", async () => {
    const r1: any = await payload_sign_verify.handler(
      { mode: "sign", payload: { z: { y: 1, x: 2 }, a: [3, 2, 1] }, secret: "k" },
      env
    );
    const r2: any = await payload_sign_verify.handler(
      { mode: "sign", payload: { a: [3, 2, 1], z: { x: 2, y: 1 } }, secret: "k" },
      env
    );
    expect(r1.signature).toBe(r2.signature);
  });

  it("verify returns valid:true for a correct signature", async () => {
    const signed: any = await payload_sign_verify.handler(
      { mode: "sign", payload: { user: "ada" }, secret: "topsecret" },
      env
    );
    const verified: any = await payload_sign_verify.handler(
      {
        mode: "verify",
        payload: { user: "ada" },
        secret: "topsecret",
        signature: signed.signature,
      },
      env
    );
    expect(verified).toEqual({ valid: true });
  });

  it("verify returns valid:false for a wrong secret", async () => {
    const signed: any = await payload_sign_verify.handler(
      { mode: "sign", payload: { user: "ada" }, secret: "topsecret" },
      env
    );
    const verified: any = await payload_sign_verify.handler(
      {
        mode: "verify",
        payload: { user: "ada" },
        secret: "wrong-secret",
        signature: signed.signature,
      },
      env
    );
    expect(verified).toEqual({ valid: false });
  });

  it("verify returns valid:false for a tampered payload", async () => {
    const signed: any = await payload_sign_verify.handler(
      { mode: "sign", payload: { amount: 100 }, secret: "topsecret" },
      env
    );
    const verified: any = await payload_sign_verify.handler(
      {
        mode: "verify",
        payload: { amount: 999 },
        secret: "topsecret",
        signature: signed.signature,
      },
      env
    );
    expect(verified).toEqual({ valid: false });
  });

  it("verify returns valid:false (not throw) for a malformed hex signature", async () => {
    const r: any = await payload_sign_verify.handler(
      { mode: "verify", payload: { a: 1 }, secret: "s", signature: "not-hex!!" },
      env
    );
    expect(r).toEqual({ valid: false });
  });

  it("rejects an invalid mode", async () => {
    await expect(
      payload_sign_verify.handler({ mode: "hash", payload: {}, secret: "s" } as any, env)
    ).rejects.toThrowError(/mode/);
  });

  it("rejects an empty secret", async () => {
    await expect(
      payload_sign_verify.handler({ mode: "sign", payload: {}, secret: "" }, env)
    ).rejects.toThrowError(/secret/);
  });

  it("rejects verify mode missing signature", async () => {
    await expect(
      payload_sign_verify.handler({ mode: "verify", payload: {}, secret: "s" } as any, env)
    ).rejects.toThrowError(/signature/);
  });

  it("rejects missing payload", async () => {
    await expect(
      payload_sign_verify.handler({ mode: "sign", secret: "s" } as any, env)
    ).rejects.toThrowError(/payload/);
  });

  it("example in the registry actually works as documented", async () => {
    const r = await payload_sign_verify.handler(
      payload_sign_verify.example.input as any,
      env
    );
    expect(r).toEqual(payload_sign_verify.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { mode: "sign" as const, payload: { x: [1, 2, 3], y: "z" }, secret: "abc" };
    const a = await payload_sign_verify.handler(input, env);
    const b = await payload_sign_verify.handler(input, env);
    expect(a).toEqual(b);
  });
});
