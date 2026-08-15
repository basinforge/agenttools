import { describe, it, expect, vi, afterEach } from "vitest";
import { html_table_extract, extractTopLevelTables, parseTable } from "../src/tools/html_table_extract";
import { Env } from "../src/lib/types";

const env = {} as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("html_table_extract", () => {
  it("parses a simple table with thead/tbody and colspan", async () => {
    const r: any = await html_table_extract.handler(
      {
        html:
          '<table><thead><tr><th>Name</th><th colspan="2">Score</th></tr></thead>' +
          "<tbody><tr><td>Ada</td><td>9</td><td>10</td></tr></tbody></table>",
      },
      env
    );
    expect(r.table_count).toBe(1);
    expect(r.tables[0].headers).toEqual(["Name", "Score", "Score"]);
    expect(r.tables[0].rows).toEqual([["Ada", "9", "10"]]);
    expect(r.tables[0].row_count).toBe(1);
    expect(r.tables[0].col_count).toBe(3);
  });

  it("falls back to an all-th first row as headers when there's no thead", async () => {
    const r: any = await html_table_extract.handler(
      { html: "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>" },
      env
    );
    expect(r.tables[0].headers).toEqual(["A", "B"]);
    expect(r.tables[0].rows).toEqual([["1", "2"]]);
  });

  it("treats all rows as data when the first row is not all-th", async () => {
    const r: any = await html_table_extract.handler(
      { html: "<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>" },
      env
    );
    expect(r.tables[0].headers).toEqual([]);
    expect(r.tables[0].rows).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("extracts a caption", async () => {
    const r: any = await html_table_extract.handler(
      { html: "<table><caption>My Table</caption><tr><td>x</td></tr></table>" },
      env
    );
    expect(r.tables[0].caption).toBe("My Table");
  });

  it("handles multiple top-level tables", async () => {
    const r: any = await html_table_extract.handler(
      { html: "<table><tr><td>1</td></tr></table><p>text</p><table><tr><td>2</td></tr></table>" },
      env
    );
    expect(r.table_count).toBe(2);
    expect(r.tables[0].rows).toEqual([["1"]]);
    expect(r.tables[1].rows).toEqual([["2"]]);
  });

  it("skips nested tables and notes it in warnings", async () => {
    const r: any = await html_table_extract.handler(
      {
        html:
          "<table><tr><td>outer1<table><tr><td>inner</td></tr></table></td><td>outer2</td></tr></table>",
      },
      env
    );
    expect(r.table_count).toBe(1);
    expect(r.tables[0].warnings).toContain("table contained a nested <table>; nested table content was skipped");
    expect(r.tables[0].rows[0].join(" ")).not.toContain("inner");
  });

  it("caps at the first 50 tables and reports truncated", async () => {
    const html = Array.from({ length: 55 }, (_, i) => `<table><tr><td>${i}</td></tr></table>`).join("");
    const r: any = await html_table_extract.handler({ html }, env);
    expect(r.table_count).toBe(50);
    expect(r.truncated).toBe(true);
  });

  it("returns empty tables array when there are no tables", async () => {
    const r: any = await html_table_extract.handler({ html: "<p>no tables here</p>" }, env);
    expect(r.tables).toEqual([]);
    expect(r.table_count).toBe(0);
    expect(r.truncated).toBe(false);
  });

  it("decodes HTML entities in cell text", async () => {
    const r: any = await html_table_extract.handler(
      { html: "<table><tr><td>Fish &amp; Chips</td></tr></table>" },
      env
    );
    expect(r.tables[0].rows[0][0]).toBe("Fish & Chips");
  });

  it("fetches via guardedFetch when url is given", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<table><tr><td>remote</td></tr></table>", { status: 200 }))
    );
    const r: any = await html_table_extract.handler({ url: "https://example.com/page" }, env);
    expect(r.tables[0].rows).toEqual([["remote"]]);
  });

  it("rejects when neither url nor html given", async () => {
    await expect(html_table_extract.handler({} as any, env)).rejects.toThrowError(/exactly one/);
  });

  it("rejects when both url and html given", async () => {
    await expect(
      html_table_extract.handler({ url: "https://example.com", html: "<table></table>" } as any, env)
    ).rejects.toThrowError(/exactly one/);
  });

  it("rejects oversized html", async () => {
    await expect(html_table_extract.handler({ html: "a".repeat(1_000_001) } as any, env)).rejects.toThrowError(
      /1MB/
    );
  });

  it("example in the registry actually works as documented", async () => {
    const r = await html_table_extract.handler(html_table_extract.example.input as any, env);
    expect(r).toEqual(html_table_extract.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { html: "<table><tr><th>A</th></tr><tr><td>1</td></tr></table>" };
    const a = await html_table_extract.handler(input, env);
    const b = await html_table_extract.handler(input, env);
    expect(a).toEqual(b);
  });
});

describe("extractTopLevelTables / parseTable (pure, no network)", () => {
  it("finds top-level table boundaries correctly with nested tables", () => {
    const { blocks } = extractTopLevelTables(
      "<table><tr><td><table><tr><td>x</td></tr></table></td></tr></table>"
    );
    expect(blocks.length).toBe(1);
  });

  it("parseTable handles an empty table", () => {
    const t = parseTable("<table></table>");
    expect(t.headers).toEqual([]);
    expect(t.rows).toEqual([]);
    expect(t.row_count).toBe(0);
    expect(t.col_count).toBe(0);
  });
});
