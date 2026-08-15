import { describe, it, expect } from "vitest";
import { unit_normalize } from "../src/tools/unit_normalize";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("unit_normalize", () => {
  it("parses a quantity string with a compound unit symbol", async () => {
    const r: any = await unit_normalize.handler({ quantity: "3.3 kΩ" }, env);
    expect(r).toEqual({
      value: 3300,
      unit: "ohm",
      dimension: "resistance",
      input_value: 3.3,
      input_unit: "kΩ",
    });
  });

  it("parses value+unit form", async () => {
    const r: any = await unit_normalize.handler({ value: 45, unit: "mph" }, env);
    expect(r.dimension).toBe("speed");
    expect(r.value).toBeCloseTo(20.1168, 4);
    expect(r.unit).toBe("m/s");
  });

  it("parses a no-space quantity string", async () => {
    const r: any = await unit_normalize.handler({ quantity: "2.5GHz" }, env);
    expect(r.dimension).toBe("frequency");
    expect(r.value).toBe(2.5e9);
  });

  it("handles temperature with offset (Celsius -> Kelvin)", async () => {
    const r: any = await unit_normalize.handler({ value: 0, unit: "C" }, env);
    expect(r.dimension).toBe("temperature");
    expect(r.unit).toBe("K");
    expect(r.value).toBeCloseTo(273.15, 5);
  });

  it("handles Fahrenheit to Kelvin", async () => {
    const r: any = await unit_normalize.handler({ value: 32, unit: "F" }, env);
    expect(r.value).toBeCloseTo(273.15, 5);
  });

  it("handles data size with SI decimal vs IEC binary prefixes", async () => {
    const decimal: any = await unit_normalize.handler({ value: 1, unit: "KB" }, env);
    const binary: any = await unit_normalize.handler({ value: 1, unit: "KiB" }, env);
    expect(decimal.value).toBe(8000);
    expect(binary.value).toBe(8192);
    expect(decimal.dimension).toBe("data_size");
  });

  it("handles mass (pounds to kg)", async () => {
    const r: any = await unit_normalize.handler({ value: 1, unit: "lb" }, env);
    expect(r.value).toBeCloseTo(0.45359237, 8);
    expect(r.unit).toBe("kg");
  });

  it("handles length (miles to meters)", async () => {
    const r: any = await unit_normalize.handler({ value: 1, unit: "mile" }, env);
    expect(r.value).toBeCloseTo(1609.344, 3);
  });

  it("handles pressure (psi to Pa)", async () => {
    const r: any = await unit_normalize.handler({ value: 1, unit: "psi" }, env);
    expect(r.value).toBeCloseTo(6894.757293, 4);
  });

  it("handles energy (kWh to J)", async () => {
    const r: any = await unit_normalize.handler({ value: 1, unit: "kWh" }, env);
    expect(r.value).toBe(3.6e6);
  });

  it("rejects an unrecognized unit with a 422 listing supported dimensions", async () => {
    await expect(
      unit_normalize.handler({ value: 1, unit: "furlongs" }, env)
    ).rejects.toMatchObject({ status: 422 });
    try {
      await unit_normalize.handler({ value: 1, unit: "furlongs" }, env);
    } catch (e: any) {
      expect(e.message).toContain("length");
      expect(e.message).toContain("mass");
    }
  });

  it("rejects an unparseable quantity string", async () => {
    await expect(
      unit_normalize.handler({ quantity: "not a quantity" }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects when neither quantity nor value+unit is given", async () => {
    await expect(unit_normalize.handler({}, env)).rejects.toMatchObject({ status: 422 });
  });

  it("rejects non-finite value", async () => {
    await expect(
      unit_normalize.handler({ value: NaN, unit: "m" }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("example in the registry actually works as documented", async () => {
    const r = await unit_normalize.handler(unit_normalize.example.input as any, env);
    expect(r).toEqual(unit_normalize.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { quantity: "100 kph" };
    const a = await unit_normalize.handler(input, env);
    const b = await unit_normalize.handler(input, env);
    expect(a).toEqual(b);
  });
});
