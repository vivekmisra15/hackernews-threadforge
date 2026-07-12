-- Migration 003: Refine constraints and schema for Silver layer production readiness.
--
-- Changes:
--   1. Add story_id context column to raw_responses so transform queries can
--      scope by story without re-joining through parsed JSONB.
--   2. Add deduplication constraint on (item_id, checksum) so that identical
--      API responses for the same item are idempotently ignored.
--   3. Drop the enforced FK on comments.parent_comment_id. Hierarchy integrity
--      is now maintained exclusively by the closure table. The column is kept
--      as a plain reference for readability; the closure table is the authority.

BEGIN;

ALTER TABLE raw_responses
  ADD COLUMN IF NOT EXISTS story_id BIGINT;

CREATE INDEX IF NOT EXISTS idx_raw_responses_story_id
  ON raw_responses (story_id)
  WHERE story_id IS NOT NULL;

ALTER TABLE raw_responses
  ADD CONSTRAINT raw_responses_item_id_checksum_key
  UNIQUE (item_id, checksum);

-- Hierarchy fidelity is owned by comment_closure; drop FK to avoid ordering
-- constraints during BFS ingestion transactions.
ALTER TABLE comments
  DROP CONSTRAINT IF EXISTS comments_parent_comment_id_fkey;

COMMIT;
