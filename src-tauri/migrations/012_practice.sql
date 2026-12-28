-- The surrounding transaction also indexes exclusions on pre-existing documents.
ALTER TABLE knowledge_node_index ADD COLUMN excluded_sides INTEGER NOT NULL DEFAULT 0;
CREATE TABLE practice_items(
  source TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('move','calculation','refutation')),
  saved INTEGER NOT NULL DEFAULT 0,
  due_ms INTEGER NOT NULL,
  reviewed_ms INTEGER, stability REAL, difficulty REAL,
  PRIMARY KEY(source,mode)
);
CREATE TABLE practice_attempts(
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL, mode TEXT NOT NULL, answered_ms INTEGER NOT NULL,
  report TEXT NOT NULL,
  FOREIGN KEY(source,mode) REFERENCES practice_items(source,mode)
);
CREATE INDEX practice_history ON practice_attempts(source,mode,answered_ms DESC);
CREATE TABLE practice_causes(
  source TEXT PRIMARY KEY, cause TEXT NOT NULL
);
PRAGMA user_version=12;
