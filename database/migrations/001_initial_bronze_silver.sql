BEGIN;

CREATE TABLE IF NOT EXISTS raw_responses (
  id BIGSERIAL PRIMARY KEY,
  item_id BIGINT NOT NULL,
  endpoint TEXT NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL,
  attempt INT NOT NULL,
  status_code INT,
  payload JSONB NOT NULL,
  checksum CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_raw_responses_item_id ON raw_responses (item_id);
CREATE INDEX IF NOT EXISTS idx_raw_responses_fetched_at ON raw_responses (fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_raw_responses_checksum ON raw_responses (checksum);

CREATE TABLE IF NOT EXISTS story_ingestion_runs (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  status TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB
);

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  hn_user_id TEXT NOT NULL UNIQUE,
  about TEXT,
  karma INT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stories (
  id BIGINT PRIMARY KEY,
  by_user_id BIGINT REFERENCES users(id),
  title TEXT,
  url TEXT,
  score INT,
  descendants INT,
  time_unix BIGINT,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  is_dead BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS comments (
  id BIGINT PRIMARY KEY,
  story_id BIGINT NOT NULL REFERENCES stories(id),
  parent_comment_id BIGINT REFERENCES comments(id),
  by_user_id BIGINT REFERENCES users(id),
  text TEXT,
  time_unix BIGINT,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  is_dead BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comments_story_id ON comments (story_id);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments (parent_comment_id);
CREATE INDEX IF NOT EXISTS idx_comments_story_parent ON comments (story_id, parent_comment_id);

CREATE TABLE IF NOT EXISTS comment_closure (
  ancestor_id BIGINT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  descendant_id BIGINT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  depth INT NOT NULL CHECK (depth >= 0),
  PRIMARY KEY (ancestor_id, descendant_id)
);

CREATE INDEX IF NOT EXISTS idx_comment_closure_descendant_depth ON comment_closure (descendant_id, depth);
CREATE INDEX IF NOT EXISTS idx_comment_closure_ancestor_depth ON comment_closure (ancestor_id, depth);

COMMIT;
