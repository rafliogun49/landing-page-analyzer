CREATE TABLE analyses (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'unreadable', 'error')),
  unreadable_reason TEXT,
  result_json TEXT,
  score INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
