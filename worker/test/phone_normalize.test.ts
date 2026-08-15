import { describe, it, expect } from "vitest";
import { phone_normalize } from "../src/tools/phone_normalize";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("phone_normalize", () => {
  it("parses a US number with country hint", async () => {
    const r: any = await phone_normalize.handler(
      { phone: "(415) 555-2671", country: "US" },
      env
    );
    expect(r).toEqual({
      valid: true,
      e164: "+14155552671",
      country: "US",
      country_calling_code: "1",
      national_number: "4155552671",
      type: "FIXED_LINE_OR_MOBILE",
    });
  });

  it("parses a number with explicit + country code, no hint needed", async () => {
    const r: any = await phone_normalize.handler({ phone: "+14155552671" }, env);
    expect(r.valid).toBe(true);
    expect(r.e164).toBe("+14155552671");
    expect(r.country).toBe("US");
  });

  it("parses a UK number", async () => {
    const r: any = await phone_normalize.handler({ phone: "+44 20 7946 0958" }, env);
    expect(r.valid).toBe(true);
    expect(r.country).toBe("GB");
    expect(r.e164).toBe("+442079460958");
  });

  it("returns valid:false for garbage input rather than throwing", async () => {
    const r: any = await phone_normalize.handler({ phone: "not a phone number" }, env);
    expect(r.valid).toBe(false);
    expect(typeof r.reason).toBe("string");
  });

  it("returns valid:false for a too-short number", async () => {
    const r: any = await phone_normalize.handler({ phone: "123", country: "US" }, env);
    expect(r.valid).toBe(false);
  });

  it("rejects an empty phone string", async () => {
    await expect(phone_normalize.handler({ phone: "" }, env)).rejects.toThrow();
  });

  it("rejects a malformed country hint", async () => {
    await expect(
      phone_normalize.handler({ phone: "4155552671", country: "USA" }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("example in the registry actually works as documented", async () => {
    const r = await phone_normalize.handler(phone_normalize.example.input as any, env);
    expect(r).toEqual(phone_normalize.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { phone: "+14155552671" };
    const a = await phone_normalize.handler(input, env);
    const b = await phone_normalize.handler(input, env);
    expect(a).toEqual(b);
  });
});
