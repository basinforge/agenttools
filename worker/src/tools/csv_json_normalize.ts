import { Tool, ToolError } from "../lib/types";

/**
 * Tool #5 — CSV <-> JSON records. Hand-rolled parser, no dependency.
 * Quoting follows RFC-4180 (double-quote, "" escapes an embedded quote,
 * quoted fields may contain the delimiter or newlines). Delimiter is
 * auto-detected from {, ; \t |} unless the caller forces one. Fully blank
 * lines are skipped. csv->json values are always strings (CSV has no type
 * info); json->csv stringifies scalars and empty-strings null/undefined.
 */

const DELIMS = [",", ";", "\t", "|"] as const;

function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  while (i < n) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") {
      inQuotes = true;
      i++;
      continue;
    }
    if (c === delimiter) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (c === "\r") {
      i++;
      continue;
    }
    if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      continue;
    }
    field += c;
    i++;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // drop fully blank lines
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function detectDelimiter(text: string): string {
  const sample = text.slice(0, 20_000);
  let best = ",";
  let bestScore = -1;
  for (const d of DELIMS) {
    const rows = parseCsv(sample, d);
    if (rows.length === 0) continue;
    const lens = rows.map((r) => r.length);
    const cols = lens[0];
    if (cols <= 1) continue;
    const consistent = lens.every((l) => l === cols);
    const score = (consistent ? 1000 : 0) + cols;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function csvField(value: unknown, delimiter: string): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (s.includes(delimiter) || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export const csv_json_normalize: Tool = {
  name: "csv_json_normalize",
  description:
    "Convert CSV text to JSON records, or JSON records to CSV text — " +
    "direction is inferred from which field is supplied. Input: {csv} " +
    "(string) OR {records} (array of flat JSON objects), plus optional " +
    "{delimiter} to force one of ',' ';' '\\t' '|' instead of auto-detecting " +
    "(csv->json) or defaulting to ',' (json->csv). csv->json auto-detects " +
    "the delimiter, handles RFC-4180 double-quote escaping (embedded " +
    "delimiters/newlines inside quoted fields), and returns " +
    "{direction, delimiter, fields, records} where every record value is a " +
    "string. json->csv unions all keys across records for the header, fills " +
    "missing keys with '', and returns {direction, delimiter, csv}. " +
    "Deterministic, no LLM involved.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      csv: {
        type: "string",
        description: "CSV text to convert to JSON records. Provide this OR records, not both.",
      },
      records: {
        type: "array",
        items: { type: "object" },
        description:
          "Array of flat JSON objects to convert to CSV. Provide this OR csv, not both.",
      },
      delimiter: {
        type: "string",
        enum: [",", ";", "\t", "|"],
        description:
          "Force a delimiter instead of auto-detecting (csv->json), or use for output (json->csv). Default: auto-detect / ','.",
      },
    },
  },
  example: {
    input: {
      csv: 'name,age,city\n"Doe, John",36,"New York"\nJane,29,Boston',
    },
    output: {
      direction: "csv_to_json",
      delimiter: ",",
      fields: ["name", "age", "city"],
      records: [
        { name: "Doe, John", age: "36", city: "New York" },
        { name: "Jane", age: "29", city: "Boston" },
      ],
    },
  },
  async handler(input: {
    csv?: string;
    records?: Record<string, unknown>[];
    delimiter?: string;
  }) {
    const hasCsv = typeof input.csv === "string";
    const hasRecords = Array.isArray(input.records);
    if (hasCsv === hasRecords) {
      throw new ToolError("provide exactly one of csv (string) or records (array of objects)");
    }
    if (input.delimiter !== undefined && !DELIMS.includes(input.delimiter as any)) {
      throw new ToolError("delimiter must be one of ',' ';' '\\t' '|'");
    }

    if (hasCsv) {
      const csv = input.csv as string;
      if (csv.length === 0) throw new ToolError("csv must not be empty");
      if (csv.length > 1_000_000) throw new ToolError("csv exceeds 1MB limit", 413);

      const delimiter = input.delimiter ?? detectDelimiter(csv);
      const rows = parseCsv(csv, delimiter);
      if (rows.length === 0) throw new ToolError("csv contains no parseable rows", 422);

      const header = rows[0];
      const records = rows.slice(1).map((r) => {
        const obj: Record<string, string> = {};
        header.forEach((h, i) => {
          obj[h] = r[i] ?? "";
        });
        return obj;
      });
      return { direction: "csv_to_json", delimiter, fields: header, records };
    } else {
      const records = input.records as Record<string, unknown>[];
      if (records.length === 0) throw new ToolError("records must not be empty");
      let size: number;
      try {
        size = JSON.stringify(records).length;
      } catch {
        throw new ToolError("records must be JSON-serializable");
      }
      if (size > 1_000_000) throw new ToolError("records exceeds 1MB limit", 413);
      for (const r of records) {
        if (r === null || typeof r !== "object" || Array.isArray(r)) {
          throw new ToolError("every element of records must be a flat JSON object");
        }
      }

      const delimiter = input.delimiter ?? ",";
      const fields: string[] = [];
      for (const r of records) {
        for (const k of Object.keys(r)) {
          if (!fields.includes(k)) fields.push(k);
        }
      }
      const lines = [fields.map((f) => csvField(f, delimiter)).join(delimiter)];
      for (const r of records) {
        lines.push(fields.map((f) => csvField(r[f], delimiter)).join(delimiter));
      }
      return { direction: "json_to_csv", delimiter, csv: lines.join("\n") };
    }
  },
};
