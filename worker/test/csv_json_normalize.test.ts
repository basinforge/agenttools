import { describe, it, expect } from "vitest";
import { csv_json_normalize } from "../src/tools/csv_json_normalize";
import { Env } from "../src/lib/types";

const env = {} as Env;

describe("csv_json_normalize", () => {
  it("converts simple comma CSV to JSON records", async () => {
    const r: any = await csv_json_normalize.handler(
      { csv: "a,b\n1,2\n3,4" },
      env
    );
    expect(r).toEqual({
      direction: "csv_to_json",
      delimiter: ",",
      fields: ["a", "b"],
      records: [
        { a: "1", b: "2" },
        { a: "3", b: "4" },
      ],
    });
  });

  it("auto-detects semicolon delimiter", async () => {
    const r: any = await csv_json_normalize.handler(
      { csv: "a;b\n1;2\n3;4" },
      env
    );
    expect(r.delimiter).toBe(";");
    expect(r.records).toEqual([{ a: "1", b: "2" }, { a: "3", b: "4" }]);
  });

  it("auto-detects tab delimiter", async () => {
    const r: any = await csv_json_normalize.handler(
      { csv: "a\tb\n1\t2" },
      env
    );
    expect(r.delimiter).toBe("\t");
  });

  it("auto-detects pipe delimiter", async () => {
    const r: any = await csv_json_normalize.handler(
      { csv: "a|b\n1|2" },
      env
    );
    expect(r.delimiter).toBe("|");
  });

  it("handles quoted fields with embedded delimiter, quotes, and newlines", async () => {
    const r: any = await csv_json_normalize.handler(
      { csv: 'name,note\n"Doe, John","said ""hi""\nnew line"' },
      env
    );
    expect(r.records).toEqual([
      { name: "Doe, John", note: 'said "hi"\nnew line' },
    ]);
  });

  it("skips fully blank lines", async () => {
    const r: any = await csv_json_normalize.handler(
      { csv: "a,b\n1,2\n\n3,4\n" },
      env
    );
    expect(r.records).toEqual([{ a: "1", b: "2" }, { a: "3", b: "4" }]);
  });

  it("fills missing trailing fields with empty string", async () => {
    const r: any = await csv_json_normalize.handler(
      { csv: "a,b,c\n1,2" },
      env
    );
    expect(r.records).toEqual([{ a: "1", b: "2", c: "" }]);
  });

  it("converts JSON records to CSV, unioning keys and quoting as needed", async () => {
    const r: any = await csv_json_normalize.handler(
      {
        records: [
          { name: "Doe, John", age: 36 },
          { name: "Jane", age: 29, city: "Boston" },
        ],
      },
      env
    );
    expect(r.direction).toBe("json_to_csv");
    expect(r.delimiter).toBe(",");
    expect(r.csv).toBe(
      'name,age,city\n"Doe, John",36,\nJane,29,Boston'
    );
  });

  it("respects a forced delimiter override", async () => {
    const r: any = await csv_json_normalize.handler(
      { records: [{ a: 1, b: 2 }], delimiter: ";" },
      env
    );
    expect(r.csv).toBe("a;b\n1;2");
  });

  it("round-trips csv -> json -> csv", async () => {
    const toJson: any = await csv_json_normalize.handler(
      { csv: "a,b\n1,2\n3,4" },
      env
    );
    const back: any = await csv_json_normalize.handler(
      { records: toJson.records },
      env
    );
    expect(back.csv).toBe("a,b\n1,2\n3,4");
  });

  it("rejects when both csv and records are given", async () => {
    await expect(
      csv_json_normalize.handler({ csv: "a,b\n1,2", records: [{ a: 1 }] }, env)
    ).rejects.toThrowError(/exactly one/);
  });

  it("rejects when neither csv nor records is given", async () => {
    await expect(csv_json_normalize.handler({}, env)).rejects.toThrowError(
      /exactly one/
    );
  });

  it("rejects empty csv string", async () => {
    await expect(
      csv_json_normalize.handler({ csv: "" }, env)
    ).rejects.toThrowError(/must not be empty/);
  });

  it("rejects empty records array", async () => {
    await expect(
      csv_json_normalize.handler({ records: [] }, env)
    ).rejects.toThrowError(/must not be empty/);
  });

  it("rejects records containing non-object elements", async () => {
    await expect(
      csv_json_normalize.handler({ records: [1, 2] as any }, env)
    ).rejects.toThrowError(/flat JSON object/);
  });

  it("rejects csv over 1MB", async () => {
    const big = "a\n" + "x\n".repeat(600_000);
    await expect(
      csv_json_normalize.handler({ csv: big }, env)
    ).rejects.toThrowError(/1MB/);
  });

  it("example in the registry actually works as documented", async () => {
    const r = await csv_json_normalize.handler(
      csv_json_normalize.example.input as any,
      env
    );
    expect(r).toEqual(csv_json_normalize.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { csv: "a,b\n1,2\n3,4" };
    const a = await csv_json_normalize.handler(input, env);
    const b = await csv_json_normalize.handler(input, env);
    expect(a).toEqual(b);
  });
});
