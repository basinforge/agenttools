import { Tool, ToolError } from "../lib/types";

/**
 * Validate a single SQL statement's table and column references against a
 * caller-supplied schema map. Hand-rolled lexical extraction (no parser
 * dependency, no eval) — see the description for the exact supported subset.
 * node-sql-parser was evaluated and rejected: its published package unpacks to
 * ~90MB, unworkable for a Workers bundle, independent of its eval-safety.
 */

const KEYWORDS = new Set([
  "select", "from", "where", "join", "inner", "left", "right", "outer", "full",
  "on", "and", "or", "not", "null", "is", "in", "like", "between", "as",
  "insert", "into", "values", "update", "set", "delete", "group", "by",
  "order", "having", "limit", "offset", "distinct", "asc", "desc", "exists",
  "true", "false", "case", "when", "then", "else", "end", "union", "all",
  "count", "sum", "avg", "min", "max", "coalesce", "cast",
]);

interface ValidationResult {
  valid: boolean;
  unknown_tables: string[];
  unknown_columns: { table: string; column: string }[];
  warnings: string[];
}

function stripQuotes(id: string): string {
  const t = id.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("`") && t.endsWith("`")) ||
    (t.startsWith("[") && t.endsWith("]"))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

/** Remove string literals and comments so keyword/identifier scanning is safe. */
function stripLiteralsAndComments(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" ) {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) {
        j += sql[j] === "'" && sql[j + 1] === "'" ? 2 : 1;
      }
      out += " ".repeat(Math.min(j + 1, sql.length) - i);
      i = j + 1;
      continue;
    }
    if (c === "-" && sql[i + 1] === "-") {
      let j = sql.indexOf("\n", i);
      if (j === -1) j = sql.length;
      out += " ".repeat(j - i);
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

interface TableRef {
  table: string;
  alias: string;
}

/** Extract table references following FROM / JOIN / INTO / UPDATE, with optional AS alias. */
function extractTables(sql: string): TableRef[] {
  const refs: TableRef[] = [];
  const idPattern = "(\"[^\"]+\"|`[^`]+`|\\[[^\\]]+\\]|[A-Za-z_][A-Za-z0-9_]*)";
  const nonAliasKeywords =
    "where|join|on|group|order|having|limit|set|values|from|left|right|inner|outer|full|union|and|or";
  // FROM/JOIN <table> [AS] [alias], with FROM allowing a comma-separated list.
  // The optional alias group must not swallow the next clause's keyword (e.g.
  // "FROM users JOIN orders" must not treat JOIN as an alias for users).
  const clauseRe = new RegExp(
    `\\b(from|join|into|update)\\s+${idPattern}(?:\\s+(?:as\\s+)?(?!(?:${nonAliasKeywords})\\b)${idPattern})?`,
    "gi"
  );
  let m: RegExpExecArray | null;
  while ((m = clauseRe.exec(sql))) {
    const table = stripQuotes(m[2]);
    let alias = m[3] ? stripQuotes(m[3]) : table;
    const aliasLower = alias.toLowerCase();
    if (KEYWORDS.has(aliasLower)) alias = table; // "AS" mis-swallowed a keyword; not a real alias
    refs.push({ table, alias });
  }
  // Comma-separated additional tables after FROM: "FROM a, b c"
  const fromListRe = /\bfrom\s+([^;]+?)(?=\bwhere\b|\bjoin\b|\bgroup\b|\border\b|\bhaving\b|\blimit\b|$)/gi;
  while ((m = fromListRe.exec(sql))) {
    const list = m[1].split(",");
    for (const item of list.slice(1)) {
      // first item already captured by clauseRe
      const parts = item.trim().split(/\s+(?:as\s+)?/i).filter(Boolean);
      if (parts.length === 0) continue;
      const table = stripQuotes(parts[0]);
      const alias = parts.length > 1 ? stripQuotes(parts[1]) : table;
      if (table) refs.push({ table, alias });
    }
  }
  return refs;
}

/** Extract INSERT INTO table (col1, col2, ...) column list, if present. */
function extractInsertColumns(sql: string): string[] {
  const m = sql.match(/\binsert\s+into\s+\S+\s*\(([^)]*)\)/i);
  if (!m) return [];
  return m[1]
    .split(",")
    .map((c) => stripQuotes(c.trim()))
    .filter(Boolean);
}

const IDENT_QUALIFIED = /([A-Za-z_][A-Za-z0-9_]*|"[^"]+"|`[^`]+`)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*|"[^"]+"|`[^`]+`)/g;
const IDENT_BARE = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;

function sliceClause(sql: string, start: RegExp, stops: string[]): string | null {
  const m = start.exec(sql);
  if (!m) return null;
  const from = m.index + m[0].length;
  const rest = sql.slice(from);
  let end = rest.length;
  for (const stop of stops) {
    const re = new RegExp(`\\b${stop}\\b`, "i");
    const sm = re.exec(rest);
    if (sm && sm.index < end) end = sm.index;
  }
  return rest.slice(0, end);
}

interface ColumnRef {
  qualifier: string | null; // alias/table, or null if unqualified
  column: string;
}

function extractColumnRefs(clause: string): ColumnRef[] {
  const refs: ColumnRef[] = [];
  const consumed = new Set<number>();
  let m: RegExpExecArray | null;
  const qualRe = new RegExp(IDENT_QUALIFIED.source, "g");
  while ((m = qualRe.exec(clause))) {
    const qualifier = stripQuotes(m[1]);
    const column = stripQuotes(m[2]);
    if (column === "*") continue;
    if (!KEYWORDS.has(qualifier.toLowerCase())) {
      refs.push({ qualifier, column });
    }
    for (let k = m.index; k < m.index + m[0].length; k++) consumed.add(k);
  }
  const bareRe = new RegExp(IDENT_BARE.source, "g");
  while ((m = bareRe.exec(clause))) {
    if (consumed.has(m.index)) continue;
    const word = m[1];
    const lower = word.toLowerCase();
    if (KEYWORDS.has(lower)) continue;
    if (/^\d+$/.test(word)) continue;
    // Skip function calls: identifier immediately followed by '('
    const after = clause.slice(m.index + word.length).match(/^\s*\(/);
    if (after) continue;
    refs.push({ qualifier: null, column: word });
  }
  return refs;
}

export function validateSql(sql: string, schema: Record<string, string[]>): ValidationResult {
  const cleaned = stripLiteralsAndComments(sql);
  const trimmed = cleaned.trim();
  const firstWord = (trimmed.match(/^[A-Za-z]+/) ?? [""])[0].toLowerCase();
  if (!["select", "insert", "update", "delete"].includes(firstWord)) {
    throw new ToolError(
      "unsupported or unparseable SQL statement: only SELECT, INSERT, UPDATE, DELETE are supported",
      422
    );
  }

  const tableRefs = extractTables(cleaned);
  const schemaTables = new Set(Object.keys(schema).map((t) => t.toLowerCase()));
  const unknown_tables: string[] = [];
  const seenUnknownTables = new Set<string>();
  const aliasToTable = new Map<string, string>(); // alias(lower) -> real table name (as in schema, or as written)

  for (const ref of tableRefs) {
    const tableLower = ref.table.toLowerCase();
    if (!schemaTables.has(tableLower)) {
      if (!seenUnknownTables.has(tableLower)) {
        unknown_tables.push(ref.table);
        seenUnknownTables.add(tableLower);
      }
    }
    aliasToTable.set(ref.alias.toLowerCase(), ref.table);
    aliasToTable.set(tableLower, ref.table); // table's own name also resolves to itself
  }

  const singleTable = tableRefs.length === 1 ? tableRefs[0].table : null;

  const columnRefs: ColumnRef[] = [];
  const selectList = sliceClause(cleaned, /\bselect\s+(?:distinct\s+)?/i, ["from"]);
  if (selectList) columnRefs.push(...extractColumnRefs(selectList));
  const whereClause = sliceClause(cleaned, /\bwhere\b/i, ["group by", "order by", "limit", "having"]);
  if (whereClause) columnRefs.push(...extractColumnRefs(whereClause));
  const onMatches = cleaned.match(/\bon\b[\s\S]*?(?=\bjoin\b|\bwhere\b|\bgroup\b|\border\b|$)/gi) ?? [];
  for (const onClause of onMatches) columnRefs.push(...extractColumnRefs(onClause.replace(/^on\b/i, "")));
  const setClause = sliceClause(cleaned, /\bset\b/i, ["where"]);
  if (setClause) columnRefs.push(...extractColumnRefs(setClause));

  const insertCols = extractInsertColumns(cleaned);
  for (const col of insertCols) columnRefs.push({ qualifier: singleTable, column: col });

  const unknown_columns: { table: string; column: string }[] = [];
  const seenUnknownCols = new Set<string>();
  const warnings: string[] = [];
  const ambiguousReported = new Set<string>();

  for (const ref of columnRefs) {
    let resolvedTable: string | null = null;
    if (ref.qualifier) {
      const mapped = aliasToTable.get(ref.qualifier.toLowerCase());
      if (!mapped) {
        const w = `qualifier '${ref.qualifier}' does not match any table or alias in scope; column '${ref.column}' was not checked`;
        if (!warnings.includes(w)) warnings.push(w);
        continue;
      }
      resolvedTable = mapped;
    } else if (singleTable) {
      resolvedTable = singleTable;
    } else if (tableRefs.length > 1) {
      const key = ref.column.toLowerCase();
      if (!ambiguousReported.has(key)) {
        warnings.push(
          `unqualified column '${ref.column}' cannot be resolved to one table (multiple tables in scope); only qualified references are checked`
        );
        ambiguousReported.add(key);
      }
      continue;
    } else {
      continue; // no tables in scope at all; nothing to check against
    }

    const tableLower = resolvedTable.toLowerCase();
    if (!schemaTables.has(tableLower)) continue; // already flagged as unknown_table
    const schemaKey = Object.keys(schema).find((k) => k.toLowerCase() === tableLower)!;
    const knownCols = new Set(schema[schemaKey].map((c) => c.toLowerCase()));
    if (!knownCols.has(ref.column.toLowerCase())) {
      const dedupeKey = `${tableLower}.${ref.column.toLowerCase()}`;
      if (!seenUnknownCols.has(dedupeKey)) {
        unknown_columns.push({ table: schemaKey, column: ref.column });
        seenUnknownCols.add(dedupeKey);
      }
    }
  }

  return {
    valid: unknown_tables.length === 0 && unknown_columns.length === 0,
    unknown_tables,
    unknown_columns,
    warnings,
  };
}

export const sql_validate_against_schema: Tool = {
  name: "sql_validate_against_schema",
  description:
    "Check a single SQL statement's table and column references against a " +
    "caller-supplied schema, without executing it. Input: {sql: string, " +
    "schema: {<table>: string[] (column names)}}. Output: {valid, " +
    "unknown_tables: string[], unknown_columns: [{table, column}], " +
    "warnings: string[]}. Supports SELECT/INSERT/UPDATE/DELETE with FROM, " +
    "JOIN (any type)/ON, WHERE, SET, comma-joined FROM lists, table aliases " +
    "(with or without AS), and quoted identifiers (\"...\", `...`, [...]). " +
    "Table/column matching is case-insensitive. Does NOT support CTEs " +
    "(WITH), subqueries, or nested/derived tables beyond one level; " +
    "unqualified columns are only checked when exactly one table is in scope " +
    "(otherwise a warning is added and that column is skipped, never falsely " +
    "flagged). This is lexical extraction, not a full SQL parser or grammar " +
    "validator — it will not catch syntax errors unrelated to table/column " +
    "names. Deterministic, no LLM, no execution, no network.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      sql: { type: "string", description: "A single SQL statement (SELECT/INSERT/UPDATE/DELETE)." },
      schema: {
        type: "object",
        description: "Map of table name -> array of known column names.",
        additionalProperties: { type: "array", items: { type: "string" } },
      },
    },
    required: ["sql", "schema"],
  },
  example: {
    input: {
      sql: "SELECT u.id, u.name, u.nickname FROM users u WHERE u.age > 18",
      schema: { users: ["id", "name", "age", "email"] },
    },
    output: {
      valid: false,
      unknown_tables: [],
      unknown_columns: [{ table: "users", column: "nickname" }],
      warnings: [],
    },
  },
  async handler(input: { sql: string; schema: Record<string, string[]> }) {
    if (typeof input.sql !== "string" || input.sql.length === 0) {
      throw new ToolError("sql must be a non-empty string");
    }
    if (input.sql.length > 1_000_000) {
      throw new ToolError("sql exceeds 1MB limit", 413);
    }
    if (input.sql.includes(";") && input.sql.trim().replace(/;+\s*$/, "").includes(";")) {
      throw new ToolError("only a single SQL statement is supported (remove additional ';'-separated statements)", 422);
    }
    if (!input.schema || typeof input.schema !== "object" || Array.isArray(input.schema)) {
      throw new ToolError("schema must be an object mapping table name -> array of column names");
    }
    for (const [table, cols] of Object.entries(input.schema)) {
      if (!Array.isArray(cols) || !cols.every((c) => typeof c === "string")) {
        throw new ToolError(`schema.${table} must be an array of column-name strings`);
      }
    }
    return validateSql(input.sql, input.schema);
  },
};
