-- Adds stateful storage for page_changed_since. Apply with:
--   npx wrangler d1 execute agenttools-log --file=migrations/0001_page_state.sql          (remote)
--   npx wrangler d1 execute agenttools-log --file=migrations/0001_page_state.sql --local  (local dev)
--
-- Do NOT merge this into schema.sql; migrations are applied in order, separately.

CREATE TABLE IF NOT EXISTS page_state (
  caller TEXT NOT NULL,      -- caller-supplied namespace key (input.state_key), NOT the API key
  url TEXT NOT NULL,
  hash TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (caller, url)
);
