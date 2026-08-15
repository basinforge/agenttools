-- D1 schema for agenttools. Apply with:
--   npx wrangler d1 execute agenttools-log --file=schema.sql          (remote)
--   npx wrangler d1 execute agenttools-log --file=schema.sql --local  (local dev)

CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  tool TEXT NOT NULL,
  -- caller identity: "key:<api-key-prefix>" | "wallet:<0x…>" | "anon:<ip>"
  caller TEXT NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0,        -- 1 = settled x402 payment
  success INTEGER NOT NULL DEFAULT 0,     -- 1 = 2xx response
  status INTEGER NOT NULL,                -- HTTP status returned
  latency_ms INTEGER NOT NULL,
  is_self INTEGER NOT NULL DEFAULT 0      -- 1 = our own test traffic; excluded from metrics
);

CREATE INDEX IF NOT EXISTS idx_calls_ts ON calls (ts);
CREATE INDEX IF NOT EXISTS idx_calls_tool_ts ON calls (tool, ts);
CREATE INDEX IF NOT EXISTS idx_calls_caller_ts ON calls (caller, ts);
