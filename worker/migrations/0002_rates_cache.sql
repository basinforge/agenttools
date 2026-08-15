-- Cache for ECB daily reference exchange rates, used by currency_convert_historical.
-- Apply with:
--   npx wrangler d1 execute agenttools-log --file=migrations/0002_rates_cache.sql          (remote)
--   npx wrangler d1 execute agenttools-log --file=migrations/0002_rates_cache.sql --local  (local dev)

CREATE TABLE IF NOT EXISTS rates_cache (
  base TEXT NOT NULL,   -- always 'EUR' (ECB publishes EUR-based reference rates)
  quote TEXT NOT NULL,  -- 3-letter ISO 4217 currency code
  date TEXT NOT NULL,   -- YYYY-MM-DD, the ECB reference date
  rate REAL NOT NULL,   -- quote currency units per 1 base (EUR) unit
  PRIMARY KEY (base, quote, date)
);
