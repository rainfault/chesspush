BEGIN IMMEDIATE;
-- A relation is undirected. Editing either end changes the same row.
CREATE TABLE knowledge_relations (
    first_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
    second_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
    PRIMARY KEY (first_id, second_id),
    CHECK (first_id < second_id)
);
CREATE INDEX knowledge_relations_reverse ON knowledge_relations(second_id);
CREATE TABLE knowledge_tag_colors (
    tag_key TEXT PRIMARY KEY,
    color TEXT NOT NULL CHECK(length(color)=7)
);
CREATE TABLE knowledge_card_reviews (
    id INTEGER PRIMARY KEY,
    attempt_id TEXT NOT NULL UNIQUE,
    document_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    grade INTEGER NOT NULL CHECK (grade BETWEEN 0 AND 2),
    reviewed_at_ms INTEGER NOT NULL,
    FOREIGN KEY(document_id,revision) REFERENCES knowledge_document_versions(document_id,revision) ON DELETE CASCADE
);
CREATE INDEX knowledge_last_review ON knowledge_card_reviews(document_id,id DESC);
PRAGMA user_version=13;
COMMIT;
