CREATE TABLE llm_calls (
  id TEXT PRIMARY KEY,
  analysis_id TEXT NOT NULL,
  step TEXT NOT NULL,
  model TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'error', 'timeout', 'invalid')),
  input TEXT,
  output TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  total_tokens INTEGER,
  latency_ms INTEGER,
  cost_usd REAL,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX llm_calls_analysis_id ON llm_calls (analysis_id);
