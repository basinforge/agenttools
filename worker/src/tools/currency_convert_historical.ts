import { Tool, ToolError, Env } from "../lib/types";
import { guardedFetch } from "../lib/fetch_guard";

/**
 * Historical currency conversion using ECB daily reference rates
 * (https://data-api.ecb.europa.eu). ECB publishes rates as "quote currency per
 * 1 EUR"; non-EUR-to-non-EUR conversions are cross-converted through EUR.
 * Fetched rates are cached per (currency, date) in D1 (rates_cache) so repeat
 * calls for the same historical date don't re-fetch.
 *
 * NOTE on determinism: this tool is deterministic for a FIXED historical date
 * — ECB reference rates for a past date do not change once published. It is
 * NOT deterministic in the sense of "always available": ECB does not publish
 * rates on weekends/TARGET holidays, and rate data for very recent dates may
 * not yet be published when called. Both cases return a 422, not a guess.
 */

// The ISO 4217 codes ECB publishes daily reference rates for, against EUR.
const ECB_CURRENCIES = [
  "USD", "JPY", "BGN", "CZK", "DKK", "GBP", "HUF", "PLN", "RON", "SEK",
  "CHF", "ISK", "NOK", "TRY", "AUD", "BRL", "CAD", "CNY", "HKD", "IDR",
  "ILS", "INR", "KRW", "MXN", "MYR", "NZD", "PHP", "SGD", "THB", "ZAR",
];
const SUPPORTED_CURRENCIES = ["EUR", ...ECB_CURRENCIES];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (m < 1 || m > 12) return false;
  const daysInMonth = [31, (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d >= 1 && d <= daysInMonth[m - 1];
}

async function getCachedRate(env: Env, quote: string, date: string): Promise<number | null> {
  try {
    const row = await env.DB.prepare(
      "SELECT rate FROM rates_cache WHERE base = 'EUR' AND quote = ? AND date = ?"
    )
      .bind(quote, date)
      .first<{ rate: number }>();
    return row ? row.rate : null;
  } catch {
    // Cache unavailable (e.g. migration not applied) — fall through to a live fetch.
    return null;
  }
}

async function storeCachedRate(env: Env, quote: string, date: string, rate: number): Promise<void> {
  try {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO rates_cache (base, quote, date, rate) VALUES ('EUR', ?, ?, ?)"
    )
      .bind(quote, date, rate)
      .run();
  } catch {
    // Caching is best-effort; a failure here must not fail the call.
  }
}

async function fetchEcbRate(quote: string, date: string): Promise<number> {
  const url =
    `https://data-api.ecb.europa.eu/service/data/EXR/D.${quote}.EUR.SP00.A` +
    `?startPeriod=${date}&endPeriod=${date}&format=jsondata`;
  const res = await guardedFetch(url);
  if (res.status === 404) {
    throw new ToolError(
      `ECB has no reference rate series for currency ${quote}`,
      422
    );
  }
  if (res.status !== 200) {
    throw new ToolError(`ECB API returned unexpected status ${res.status}`, 502);
  }
  if (!res.text || res.text.trim().length === 0) {
    throw new ToolError(
      `no ECB reference rate published for ${date} (likely a weekend or TARGET holiday, or the ` +
        `date is too recent to have a published rate yet). Retry with a business-day date.`,
      422
    );
  }
  let parsed: any;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    throw new ToolError("could not parse ECB API response as JSON", 502);
  }
  const series = parsed?.dataSets?.[0]?.series;
  if (!series) {
    throw new ToolError(
      `no ECB reference rate published for ${date} (likely a weekend or TARGET holiday).`,
      422
    );
  }
  const firstKey = Object.keys(series)[0];
  const observations = series[firstKey]?.observations;
  const firstObsKey = observations ? Object.keys(observations)[0] : undefined;
  const value = firstObsKey !== undefined ? observations[firstObsKey]?.[0] : undefined;
  if (typeof value !== "number") {
    throw new ToolError(`ECB API response did not contain a rate for ${quote} on ${date}`, 502);
  }
  return value;
}

async function getRate(env: Env, currency: string, date: string): Promise<number> {
  if (currency === "EUR") return 1;
  const cached = await getCachedRate(env, currency, date);
  if (cached !== null) return cached;
  const rate = await fetchEcbRate(currency, date);
  await storeCachedRate(env, currency, date, rate);
  return rate;
}

export const currency_convert_historical: Tool = {
  name: "currency_convert_historical",
  description:
    "Convert an amount between currencies using ECB (European Central Bank) daily " +
    "reference rates for a specific historical date. Input: {amount: number, from: " +
    "string, to: string, date: 'YYYY-MM-DD'} where from/to are ISO 4217 codes. Output: " +
    "{amount, from, to, date, rate, converted}. Supported currencies: EUR plus the ~30 " +
    "currencies ECB publishes rates for (USD, GBP, JPY, CHF, CNY, INR, and others — " +
    "unsupported codes get a 422 listing the full set). Non-EUR pairs are cross-converted " +
    "through EUR. Rates are cached per (currency, date) in D1 to avoid re-fetching. " +
    "Deterministic for a FIXED historical date (published ECB rates for past dates never " +
    "change), but not evaluable for dates with no published rate: weekends, TARGET " +
    "holidays, and dates too recent to be published yet all return a 422 rather than a " +
    "guess. No LLM. Uses one outbound fetch to data-api.ecb.europa.eu per uncached rate.",
  price: "$0.002",
  inputSchema: {
    type: "object",
    properties: {
      amount: { type: "number", description: "Amount to convert, in the 'from' currency." },
      from: { type: "string", description: "3-letter ISO 4217 source currency code, e.g. 'USD'." },
      to: { type: "string", description: "3-letter ISO 4217 target currency code, e.g. 'EUR'." },
      date: { type: "string", description: "Historical date as YYYY-MM-DD to use ECB's reference rate for." },
    },
    required: ["amount", "from", "to", "date"],
  },
  example: {
    input: { amount: 100, from: "USD", to: "EUR", date: "2024-01-02" },
    output: {
      amount: 100,
      from: "USD",
      to: "EUR",
      date: "2024-01-02",
      rate: 0.9127418765972983,
      converted: 91.27,
    },
  },
  async handler(input: { amount: number; from: string; to: string; date: string }, env: Env) {
    const bodyStr = JSON.stringify(input ?? {});
    if (bodyStr.length > 1_000_000) {
      throw new ToolError("input exceeds 1MB limit", 413);
    }
    if (typeof input.amount !== "number" || !Number.isFinite(input.amount)) {
      throw new ToolError("amount must be a finite number", 422);
    }
    if (typeof input.from !== "string" || typeof input.to !== "string") {
      throw new ToolError("from and to must be 3-letter ISO 4217 currency code strings", 422);
    }
    const from = input.from.toUpperCase();
    const to = input.to.toUpperCase();
    if (typeof input.date !== "string" || !isValidDate(input.date)) {
      throw new ToolError("date must be a valid calendar date in YYYY-MM-DD format", 422);
    }
    const today = new Date().toISOString().slice(0, 10);
    if (input.date > today) {
      throw new ToolError(`date ${input.date} is in the future; no rate can exist yet`, 422);
    }
    if (!SUPPORTED_CURRENCIES.includes(from)) {
      throw new ToolError(
        `unsupported currency "${from}". Supported: ${SUPPORTED_CURRENCIES.join(", ")}`,
        422
      );
    }
    if (!SUPPORTED_CURRENCIES.includes(to)) {
      throw new ToolError(
        `unsupported currency "${to}". Supported: ${SUPPORTED_CURRENCIES.join(", ")}`,
        422
      );
    }

    const rateFrom = await getRate(env, from, input.date);
    const rateTo = await getRate(env, to, input.date);
    // rateFrom/rateTo are "currency units per 1 EUR"; cross through EUR.
    const eurAmount = input.amount / rateFrom;
    const converted = eurAmount * rateTo;
    const crossRate = rateTo / rateFrom;

    return {
      amount: input.amount,
      from,
      to,
      date: input.date,
      rate: crossRate,
      converted: Math.round(converted * 100) / 100,
    };
  },
};
