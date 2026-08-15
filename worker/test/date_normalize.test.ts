import { describe, it, expect } from "vitest";
import { date_normalize } from "../src/tools/date_normalize";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("date_normalize", () => {
  it("parses full ISO datetime with seconds and Z", async () => {
    const r: any = await date_normalize.handler(
      { date_string: "2024-03-05T10:30:00Z" },
      env
    );
    expect(r).toEqual({
      iso_8601: "2024-03-05T10:30:00Z",
      precision: "second",
      ambiguous: false,
    });
  });

  it("parses ISO date only", async () => {
    const r: any = await date_normalize.handler({ date_string: "2024-03-05" }, env);
    expect(r).toEqual({ iso_8601: "2024-03-05", precision: "day", ambiguous: false });
  });

  it("parses year-month only", async () => {
    const r: any = await date_normalize.handler({ date_string: "2024-03" }, env);
    expect(r.precision).toBe("month");
  });

  it("parses year only", async () => {
    const r: any = await date_normalize.handler({ date_string: "2024" }, env);
    expect(r).toEqual({ iso_8601: "2024", precision: "year", ambiguous: false });
  });

  it("parses month-name date 'March 5, 2024'", async () => {
    const r: any = await date_normalize.handler({ date_string: "March 5, 2024" }, env);
    expect(r).toEqual({ iso_8601: "2024-03-05", precision: "day", ambiguous: false });
  });

  it("parses 'day month year' form '5 Mar 2024'", async () => {
    const r: any = await date_normalize.handler({ date_string: "5 Mar 2024" }, env);
    expect(r).toEqual({ iso_8601: "2024-03-05", precision: "day", ambiguous: false });
  });

  it("flags ambiguous numeric date and offers both readings", async () => {
    const r: any = await date_normalize.handler({ date_string: "03/05/2024" }, env);
    expect(r.ambiguous).toBe(true);
    expect(r.iso_8601).toBe("2024-03-05"); // month-first default
    expect(r.alternatives).toEqual(["2024-03-05", "2024-05-03"]);
  });

  it("respects day_first:true to disambiguate", async () => {
    const r: any = await date_normalize.handler(
      { date_string: "03/05/2024", day_first: true },
      env
    );
    expect(r.iso_8601).toBe("2024-05-03");
    expect(r.ambiguous).toBe(false);
  });

  it("respects day_first:false to disambiguate", async () => {
    const r: any = await date_normalize.handler(
      { date_string: "03/05/2024", day_first: false },
      env
    );
    expect(r.iso_8601).toBe("2024-03-05");
    expect(r.ambiguous).toBe(false);
  });

  it("numeric date unambiguous when day > 12 (only one valid reading)", async () => {
    const r: any = await date_normalize.handler({ date_string: "25/12/2024" }, env);
    expect(r.iso_8601).toBe("2024-12-25");
    expect(r.ambiguous).toBe(false);
  });

  it("resolves a quarter to its first month, flagged ambiguous", async () => {
    const r: any = await date_normalize.handler({ date_string: "2024-Q3" }, env);
    expect(r.iso_8601).toBe("2024-07");
    expect(r.ambiguous).toBe(true);
    expect(r.alternatives).toContain("2024-07-01");
  });

  it("rejects relative dates with an explanatory 422", async () => {
    await expect(
      date_normalize.handler({ date_string: "yesterday" }, env)
    ).rejects.toMatchObject({ status: 422 });
    try {
      await date_normalize.handler({ date_string: "next Friday" }, env);
    } catch (e: any) {
      expect(e.status).toBe(422);
      expect(e.message).toMatch(/relative/);
    }
  });

  it("rejects an invalid calendar date", async () => {
    await expect(
      date_normalize.handler({ date_string: "2024-02-30" }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects unparseable garbage", async () => {
    await expect(
      date_normalize.handler({ date_string: "banana soup" }, env)
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects empty date_string", async () => {
    await expect(date_normalize.handler({ date_string: "" }, env)).rejects.toThrow();
  });

  it("example in the registry actually works as documented", async () => {
    const r = await date_normalize.handler(date_normalize.example.input as any, env);
    expect(r).toEqual(date_normalize.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { date_string: "03/05/2024" };
    const a = await date_normalize.handler(input, env);
    const b = await date_normalize.handler(input, env);
    expect(a).toEqual(b);
  });
});
