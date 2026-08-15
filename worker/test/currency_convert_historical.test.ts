import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { currency_convert_historical } from "../src/tools/currency_convert_historical";
import { Env } from "../src/lib/types";

/** Minimal in-memory fake of the D1 surface the tool actually uses. */
function makeFakeDB() {
  const store = new Map<string, number>();
  const key = (quote: string, date: string) => `EUR:${quote}:${date}`;
  return {
    _store: store,
    prepare(sql: string) {
      return {
        bind(...args: any[]) {
          return {
            async first() {
              if (sql.startsWith("SELECT")) {
                const [quote, date] = args;
                const rate = store.get(key(quote, date));
                return rate === undefined ? null : { rate };
              }
              return null;
            },
            async run() {
              if (sql.startsWith("INSERT")) {
                const [quote, date, rate] = args;
                store.set(key(quote, date), rate);
              }
              return {};
            },
          };
        },
      };
    },
  };
}

function ecbJson(dates: string[], values: number[]) {
  const observations: Record<string, any> = {};
  values.forEach((v, i) => {
    observations[String(i)] = [v, 0, 0, null, null];
  });
  return JSON.stringify({
    dataSets: [{ series: { "0:0:0:0:0": { observations } } }],
    structure: {
      dimensions: { observation: [{ values: dates.map((d) => ({ id: d })) }] },
    },
  });
}

describe("currency_convert_historical", () => {
  let env: Env;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    env = { DB: makeFakeDB() } as unknown as Env;
    fetchMock = vi.fn(async (url: string) => {
      const u = new URL(url);
      const m = u.pathname.match(/EXR\/D\.([A-Z]{3})\.EUR/);
      const currency = m ? m[1] : "";
      const date = u.searchParams.get("startPeriod")!;
      if (currency === "USD" && date === "2024-01-02") {
        return new Response(ecbJson(["2024-01-02"], [1.0956]), { status: 200 });
      }
      if (currency === "GBP" && date === "2024-01-02") {
        return new Response(ecbJson(["2024-01-02"], [0.86578]), { status: 200 });
      }
      if (date === "2024-01-06") {
        // weekend: ECB returns 200 with empty body
        return new Response("", { status: 200 });
      }
      return new Response("", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("converts USD to EUR using the ECB rate", async () => {
    const r: any = await currency_convert_historical.handler(
      { amount: 100, from: "USD", to: "EUR", date: "2024-01-02" },
      env
    );
    expect(r.converted).toBeCloseTo(91.27, 2);
    expect(r.from).toBe("USD");
    expect(r.to).toBe("EUR");
  });

  it("cross-converts USD to GBP through EUR", async () => {
    const r: any = await currency_convert_historical.handler(
      { amount: 100, from: "USD", to: "GBP", date: "2024-01-02" },
      env
    );
    // 100 USD -> EUR -> GBP
    const eur = 100 / 1.0956;
    const expected = Math.round(eur * 0.86578 * 100) / 100;
    expect(r.converted).toBe(expected);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses cache on the second call for the same currency+date (no second fetch)", async () => {
    await currency_convert_historical.handler(
      { amount: 100, from: "USD", to: "EUR", date: "2024-01-02" },
      env
    );
    const callsAfterFirst = fetchMock.mock.calls.length;
    await currency_convert_historical.handler(
      { amount: 50, from: "USD", to: "EUR", date: "2024-01-02" },
      env
    );
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst); // no new fetch
  });

  it("same-currency conversion needs no fetch", async () => {
    const r: any = await currency_convert_historical.handler(
      { amount: 42, from: "EUR", to: "EUR", date: "2024-01-02" },
      env
    );
    expect(r.converted).toBe(42);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an unsupported currency with a 422 listing supported ones", async () => {
    await expect(
      currency_convert_historical.handler(
        { amount: 1, from: "XYZ", to: "EUR", date: "2024-01-02" },
        env
      )
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a date with no published rate (weekend) with a 422, not a guess", async () => {
    await expect(
      currency_convert_historical.handler(
        { amount: 1, from: "USD", to: "EUR", date: "2024-01-06" },
        env
      )
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a malformed date", async () => {
    await expect(
      currency_convert_historical.handler(
        { amount: 1, from: "USD", to: "EUR", date: "01/02/2024" },
        env
      )
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a future date", async () => {
    await expect(
      currency_convert_historical.handler(
        { amount: 1, from: "USD", to: "EUR", date: "2999-01-01" },
        env
      )
    ).rejects.toMatchObject({ status: 422 });
  });

  it("example in the registry actually works as documented", async () => {
    const r = await currency_convert_historical.handler(
      currency_convert_historical.example.input as any,
      env
    );
    expect(r).toEqual(currency_convert_historical.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = { amount: 100, from: "USD", to: "EUR", date: "2024-01-02" };
    const a = await currency_convert_historical.handler(input, env);
    const b = await currency_convert_historical.handler(input, env);
    expect(a).toEqual(b);
  });
});
