import { Tool, ToolError } from "../lib/types";

/**
 * Deterministic date-string normalizer. No dependency, hand-rolled rules.
 * Relative forms ("yesterday", "next Friday") are rejected — a stateless,
 * deterministic tool has no "now" to anchor them to reliably, and doing so
 * would break rule #1 (same input -> same output across time).
 */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const RELATIVE_WORDS =
  /\b(today|yesterday|tomorrow|now|next|last|ago|hence|this (week|month|year))\b/i;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

function isValidYMD(y: number, mo: number, d: number): boolean {
  if (mo < 1 || mo > 12) return false;
  const daysInMonth = [31, (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d >= 1 && d <= daysInMonth[mo - 1];
}

interface Parsed {
  iso: string;
  precision: "year" | "month" | "day" | "minute" | "second";
  ambiguous: boolean;
  ambiguity_reason?: string;
  alternatives?: string[];
}

function tryIsoLike(s: string): Parsed | null {
  // Full ISO 8601 datetime, with optional seconds/fraction/timezone.
  let m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/
  );
  if (m) {
    const [, y, mo, d, h, mi, sec, tz] = m;
    const Y = Number(y), Mo = Number(mo), D = Number(d);
    if (!isValidYMD(Y, Mo, D)) throw new ToolError(`"${s}" is not a valid calendar date`, 422);
    const H = Number(h), Mi = Number(mi);
    if (H > 23 || Mi > 59) throw new ToolError(`"${s}" has an invalid time component`, 422);
    const tzStr = tz ? (tz === "Z" ? "Z" : tz.replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")) : "Z";
    const precision = sec !== undefined ? "second" : "minute";
    const iso = `${y}-${mo}-${d}T${h}:${mi}${sec !== undefined ? ":" + sec : ":00"}${tzStr}`;
    return { iso, precision, ambiguous: false };
  }

  // Date only: YYYY-MM-DD
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const [, y, mo, d] = m;
    const Y = Number(y), Mo = Number(mo), D = Number(d);
    if (!isValidYMD(Y, Mo, D)) throw new ToolError(`"${s}" is not a valid calendar date`, 422);
    return { iso: `${y}-${mo}-${d}`, precision: "day", ambiguous: false };
  }

  // Year-month: YYYY-MM
  m = s.match(/^(\d{4})-(\d{2})$/);
  if (m) {
    const [, y, mo] = m;
    const Mo = Number(mo);
    if (Mo < 1 || Mo > 12) throw new ToolError(`"${s}" has an invalid month`, 422);
    return { iso: `${y}-${mo}`, precision: "month", ambiguous: false };
  }

  // Year only
  m = s.match(/^(\d{4})$/);
  if (m) {
    return { iso: m[1], precision: "year", ambiguous: false };
  }

  // Quarter: YYYY-Q[1-4]
  m = s.match(/^(\d{4})-Q([1-4])$/i);
  if (m) {
    const [, y, q] = m;
    const startMonth = (Number(q) - 1) * 3 + 1;
    return {
      iso: `${y}-${pad(startMonth)}`,
      precision: "month",
      ambiguous: true,
      ambiguity_reason: `"${s}" names a calendar quarter, not a single date; resolved to its first month`,
      alternatives: [`${y}-${pad(startMonth)}-01`, `${y}-${pad(startMonth + 2)}`],
    };
  }

  return null;
}

function tryMonthName(s: string): Parsed | null {
  // "March 5, 2024" / "March 5 2024" / "5 March 2024" / "5 Mar 2024"
  let m = s.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const mon = MONTHS[m[1].toLowerCase()];
    if (!mon) return null;
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (!isValidYMD(y, mon, d)) throw new ToolError(`"${s}" is not a valid calendar date`, 422);
    return { iso: `${y}-${pad(mon)}-${pad(d)}`, precision: "day", ambiguous: false };
  }
  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})$/);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (!mon) return null;
    const d = Number(m[1]);
    const y = Number(m[3]);
    if (!isValidYMD(y, mon, d)) throw new ToolError(`"${s}" is not a valid calendar date`, 422);
    return { iso: `${y}-${pad(mon)}-${pad(d)}`, precision: "day", ambiguous: false };
  }
  // "Month YYYY" e.g. "March 2024"
  m = s.match(/^([A-Za-z]+)\.?\s+(\d{4})$/);
  if (m) {
    const mon = MONTHS[m[1].toLowerCase()];
    if (!mon) return null;
    return { iso: `${m[2]}-${pad(mon)}`, precision: "month", ambiguous: false };
  }
  return null;
}

function trySlashOrDash(s: string, dayFirst: boolean | undefined): Parsed | null {
  // MM/DD/YYYY, DD/MM/YYYY, MM-DD-YYYY etc, and 2-digit years.
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  let y = Number(m[3]);
  if (m[3].length === 2) y += y < 70 ? 2000 : 1900;

  const aCouldBeMonth = a >= 1 && a <= 12;
  const bCouldBeMonth = b >= 1 && b <= 12;
  const aCouldBeDay = a >= 1 && a <= 31;
  const bCouldBeDay = b >= 1 && b <= 31;

  if (dayFirst === true) {
    if (!(aCouldBeDay && bCouldBeMonth) || !isValidYMD(y, b, a)) {
      throw new ToolError(`"${s}" is not a valid date under day_first interpretation`, 422);
    }
    return { iso: `${y}-${pad(b)}-${pad(a)}`, precision: "day", ambiguous: false };
  }
  if (dayFirst === false) {
    if (!(aCouldBeMonth && bCouldBeDay) || !isValidYMD(y, a, b)) {
      throw new ToolError(`"${s}" is not a valid date under month_first (day_first=false) interpretation`, 422);
    }
    return { iso: `${y}-${pad(a)}-${pad(b)}`, precision: "day", ambiguous: false };
  }

  // day_first not given: try both interpretations.
  const monthFirstValid = aCouldBeMonth && bCouldBeDay && isValidYMD(y, a, b);
  const dayFirstValid = bCouldBeMonth && aCouldBeDay && isValidYMD(y, b, a);

  if (monthFirstValid && dayFirstValid && a !== b) {
    const monthFirstIso = `${y}-${pad(a)}-${pad(b)}`;
    const dayFirstIso = `${y}-${pad(b)}-${pad(a)}`;
    return {
      iso: monthFirstIso, // default to month-first (US convention) but flag ambiguity
      precision: "day",
      ambiguous: true,
      ambiguity_reason:
        `"${s}" could be month/day or day/month; both are valid calendar dates. ` +
        `Defaulted to month-first. Pass day_first:true/false to disambiguate.`,
      alternatives: [monthFirstIso, dayFirstIso],
    };
  }
  if (monthFirstValid) {
    return { iso: `${y}-${pad(a)}-${pad(b)}`, precision: "day", ambiguous: false };
  }
  if (dayFirstValid) {
    return { iso: `${y}-${pad(b)}-${pad(a)}`, precision: "day", ambiguous: false };
  }
  throw new ToolError(`"${s}" is not a valid date under either month-first or day-first interpretation`, 422);
}

export const date_normalize: Tool = {
  name: "date_normalize",
  description:
    "Parse a messy date string into ISO 8601, deterministically, with explicit ambiguity " +
    "flags. Input: {date_string, assume_timezone?, day_first?}. Output: {iso_8601, " +
    "precision ('year'|'month'|'day'|'minute'|'second'), ambiguous (bool), " +
    "ambiguity_reason?, alternatives?}. Handles ISO forms (2024-03-05, 2024-03, 2024), " +
    "'March 5, 2024', '5 Mar 2024', '03/05/2024' (numeric slash/dash dates: if day_first " +
    "is omitted and both readings are valid calendar dates, defaults to month-first and " +
    "returns both readings in alternatives — pass day_first to force one), and " +
    "'2024-Q3' (resolves to the quarter's first month, flagged ambiguous). Relative " +
    "dates ('yesterday', 'next Friday') are REJECTED with a 422: a deterministic tool " +
    "has no 'now' to anchor them to — resolve those yourself before calling. No " +
    "dependency, hand-rolled, deterministic, no LLM.",
  price: "$0.001",
  inputSchema: {
    type: "object",
    properties: {
      date_string: { type: "string", description: "The date text to parse." },
      assume_timezone: {
        type: "string",
        description:
          "Reserved for future use; currently informational only — dates without an explicit " +
          "offset are treated as UTC (Z) and this value is not applied to the calculation.",
      },
      day_first: {
        type: "boolean",
        description:
          "For ambiguous numeric dates like '03/05/2024': true = day/month/year, " +
          "false = month/day/year. Omit to get both readings in 'alternatives'.",
      },
    },
    required: ["date_string"],
  },
  example: {
    input: { date_string: "March 5, 2024" },
    output: { iso_8601: "2024-03-05", precision: "day", ambiguous: false },
  },
  async handler(input: { date_string: string; assume_timezone?: string; day_first?: boolean }) {
    if (typeof input.date_string !== "string" || input.date_string.length === 0) {
      throw new ToolError("date_string must be a non-empty string");
    }
    if (input.date_string.length > 1_000_000) {
      throw new ToolError("date_string exceeds 1MB limit", 413);
    }
    const s = input.date_string.trim();
    if (s.length === 0) {
      throw new ToolError("date_string must not be blank");
    }
    if (RELATIVE_WORDS.test(s)) {
      throw new ToolError(
        `"${s}" looks like a relative date expression. A deterministic tool cannot resolve ` +
          `"today"/"yesterday"/"next Friday" etc. without a clock, and doing so would make ` +
          `identical inputs produce different outputs on different days. Resolve the relative ` +
          `expression to an absolute date yourself (e.g. using the current date you already have) ` +
          `and call this tool with that absolute string instead.`,
        422
      );
    }
    if (input.day_first !== undefined && typeof input.day_first !== "boolean") {
      throw new ToolError("day_first must be a boolean if provided", 422);
    }

    let result =
      tryIsoLike(s) ?? tryMonthName(s) ?? trySlashOrDash(s, input.day_first);

    if (!result) {
      throw new ToolError(
        `could not parse "${s}" as a date. Supported forms: ISO 8601 (2024-03-05, ` +
          `2024-03-05T10:00:00Z, 2024-03, 2024, 2024-Q3), month-name dates ` +
          `('March 5, 2024', '5 Mar 2024', 'March 2024'), and numeric slash/dash dates ` +
          `('03/05/2024'). Relative dates are rejected, not unsupported-parsed.`,
        422
      );
    }

    const out: Record<string, unknown> = {
      iso_8601: result.iso,
      precision: result.precision,
      ambiguous: result.ambiguous,
    };
    if (result.ambiguity_reason) out.ambiguity_reason = result.ambiguity_reason;
    if (result.alternatives) out.alternatives = result.alternatives;
    return out;
  },
};
