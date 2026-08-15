import { Tool, ToolError, Env } from "../lib/types";
import { guardedFetch } from "../lib/fetch_guard";

/**
 * html_table_extract — hand-rolled, tolerant HTML <table> parser. No DOM
 * library (jsdom/linkedom are too heavy for Workers); regex/scanning based.
 * Handles thead/tbody, th-as-first-row fallback, colspan (repeats value),
 * and skips nested tables (with a warning) rather than mis-parsing them.
 */

const MAX_TABLES = 50;

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      try {
        return String.fromCodePoint(parseInt(n, 10));
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n) => {
      try {
        return String.fromCodePoint(parseInt(n, 16));
      } catch {
        return "";
      }
    });
}

function textOf(fragment: string): string {
  return decodeEntities(fragment.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

interface Cell {
  text: string;
  colspan: number;
}

/** Extract all top-level <table>...</table> blocks. Nested tables are
 * stripped out of their parent's HTML (with a warning) so their content
 * doesn't leak into the parent's rows. */
export function extractTopLevelTables(html: string): { blocks: string[]; nestedSkipped: number } {
  const tagRe = /<table\b[^>]*>|<\/table\s*>/gi;
  const blocks: string[] = [];
  let depth = 0;
  let start = -1;
  let nestedSkipped = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    const isOpen = m[0][1] !== "/";
    if (isOpen) {
      if (depth === 0) start = m.index;
      else nestedSkipped++;
      depth++;
    } else {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          blocks.push(html.slice(start, m.index + m[0].length));
          start = -1;
        }
      }
    }
  }
  return { blocks, nestedSkipped };
}

/** Remove nested <table>...</table> blocks from within an outer table's HTML. */
function stripNestedTables(tableHtml: string): { stripped: string; hadNested: boolean } {
  // tableHtml starts with the outer <table ...> tag; find nested tables inside.
  const openTagMatch = tableHtml.match(/^<table\b[^>]*>/i);
  const bodyStart = openTagMatch ? openTagMatch[0].length : 0;
  const bodyEnd = tableHtml.length - "</table>".length;
  let body = tableHtml.slice(bodyStart, Math.max(bodyStart, bodyEnd));

  let hadNested = false;
  const tagRe = /<table\b[^>]*>|<\/table\s*>/gi;
  let depth = 0;
  let start = -1;
  const removeRanges: [number, number][] = [];
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(body))) {
    const isOpen = m[0][1] !== "/";
    if (isOpen) {
      if (depth === 0) start = m.index;
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        removeRanges.push([start, m.index + m[0].length]);
        start = -1;
      }
    }
  }
  if (removeRanges.length > 0) {
    hadNested = true;
    let out = "";
    let last = 0;
    for (const [s, e] of removeRanges) {
      out += body.slice(last, s);
      last = e;
    }
    out += body.slice(last);
    body = out;
  }
  return { stripped: body, hadNested };
}

function parseCells(rowHtml: string, cellTag: "th" | "td" | "any"): Cell[] {
  const re = /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
  const cells: Cell[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(rowHtml))) {
    if (cellTag !== "any" && m[1].toLowerCase() !== cellTag) continue;
    const attrs = m[2];
    const colspanMatch = attrs.match(/\bcolspan\s*=\s*["']?(\d+)/i);
    const colspan = colspanMatch ? Math.max(1, parseInt(colspanMatch[1], 10)) : 1;
    cells.push({ text: textOf(m[3]), colspan });
  }
  return cells;
}

function expandColspan(cells: Cell[]): string[] {
  const out: string[] = [];
  for (const c of cells) {
    for (let i = 0; i < c.colspan; i++) out.push(c.text);
  }
  return out;
}

function extractRows(sectionHtml: string): string[] {
  const rows: string[] = [];
  const re = /<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sectionHtml))) rows.push(m[1]);
  return rows;
}

export interface ParsedTable {
  caption?: string;
  headers: string[];
  rows: string[][];
  row_count: number;
  col_count: number;
  warnings?: string[];
}

export function parseTable(tableHtml: string): ParsedTable {
  const warnings: string[] = [];
  const { stripped, hadNested } = stripNestedTables(tableHtml);
  if (hadNested) warnings.push("table contained a nested <table>; nested table content was skipped");

  const captionMatch = stripped.match(/<caption\b[^>]*>([\s\S]*?)<\/caption\s*>/i);
  const caption = captionMatch ? textOf(captionMatch[1]) : undefined;

  const theadMatch = stripped.match(/<thead\b[^>]*>([\s\S]*?)<\/thead\s*>/i);
  const tbodyMatches = [...stripped.matchAll(/<tbody\b[^>]*>([\s\S]*?)<\/tbody\s*>/gi)];

  let headers: string[] = [];
  let dataRowsHtml: string[] = [];

  if (theadMatch) {
    const theadRows = extractRows(theadMatch[1]);
    if (theadRows.length > 0) {
      headers = expandColspan(parseCells(theadRows[0], "any"));
      // any further rows inside thead (rare) are treated as data
      dataRowsHtml.push(...theadRows.slice(1));
    }
    if (tbodyMatches.length > 0) {
      for (const tb of tbodyMatches) dataRowsHtml.push(...extractRows(tb[1]));
    } else {
      // no explicit tbody: everything after thead in the table is data
      const afterThead = stripped.slice(stripped.indexOf(theadMatch[0]) + theadMatch[0].length);
      dataRowsHtml.push(...extractRows(afterThead));
    }
  } else {
    const allRowsHtml = tbodyMatches.length > 0
      ? tbodyMatches.flatMap((tb) => extractRows(tb[1]))
      : extractRows(stripped);

    if (allRowsHtml.length > 0) {
      const firstRowCells = parseCells(allRowsHtml[0], "any");
      const thCells = parseCells(allRowsHtml[0], "th");
      const isHeaderRow = firstRowCells.length > 0 && thCells.length === firstRowCells.length;
      if (isHeaderRow) {
        headers = expandColspan(thCells);
        dataRowsHtml = allRowsHtml.slice(1);
      } else {
        dataRowsHtml = allRowsHtml;
      }
    }
  }

  const rows = dataRowsHtml
    .map((rowHtml) => expandColspan(parseCells(rowHtml, "any")))
    .filter((r) => r.length > 0);

  const col_count = Math.max(headers.length, ...rows.map((r) => r.length), 0);

  const result: ParsedTable = {
    headers,
    rows,
    row_count: rows.length,
    col_count,
  };
  if (caption !== undefined) result.caption = caption;
  if (warnings.length > 0) result.warnings = warnings;
  return result;
}

export const html_table_extract: Tool = {
  name: "html_table_extract",
  description:
    "Extract <table> elements from HTML into structured JSON, without a DOM library. " +
    "Input: {html} or {url} (exactly one). `url` is fetched via guarded HTTP GET " +
    "(http/https only, private hosts blocked). Output: {tables: [{caption?, headers: " +
    "string[], rows: string[][], row_count, col_count, warnings?}], table_count, " +
    "truncated}. Handles thead/tbody, falls back to treating an all-<th> first row as " +
    "headers when there's no thead, and repeats a cell's value across colspan columns. " +
    "Nested tables are skipped (not merged into the parent's rows) and noted per-table " +
    "in `warnings`. Only the first 50 tables in the document are processed; `truncated` " +
    "is true if more existed. Deterministic, no LLM.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      html: { type: "string", description: "Raw HTML containing one or more <table> elements." },
      url: { type: "string", description: "Page URL to fetch (http/https only)." },
    },
    required: [],
  },
  example: {
    input: {
      html:
        "<table><caption>Fruit Prices</caption><thead><tr><th>Fruit</th><th colspan=\"2\">Price</th></tr></thead>" +
        "<tbody><tr><td>Apple</td><td>1</td><td>USD</td></tr><tr><td>Pear</td><td>2</td><td>USD</td></tr></tbody></table>",
    },
    output: {
      tables: [
        {
          caption: "Fruit Prices",
          headers: ["Fruit", "Price", "Price"],
          rows: [
            ["Apple", "1", "USD"],
            ["Pear", "2", "USD"],
          ],
          row_count: 2,
          col_count: 3,
        },
      ],
      table_count: 1,
      truncated: false,
    },
  },
  async handler(input: { html?: string; url?: string }, _env: Env) {
    if (!input.url && !input.html) {
      throw new ToolError("provide exactly one of url or html");
    }
    if (input.url && input.html) {
      throw new ToolError("provide exactly one of url or html, not both");
    }
    if ((input.html?.length ?? 0) > 1_000_000) {
      throw new ToolError("html exceeds 1MB limit", 413);
    }

    let html: string;
    if (input.html !== undefined) {
      html = input.html;
    } else {
      const res = await guardedFetch(input.url as string);
      html = res.text;
    }

    const { blocks } = extractTopLevelTables(html);
    const truncated = blocks.length > MAX_TABLES;
    const tables = blocks.slice(0, MAX_TABLES).map(parseTable);

    return { tables, table_count: tables.length, truncated };
  },
};
