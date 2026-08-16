-- Migration 005: Fix inflated counts in the story_metrics materialized view.
--
-- Problem:
--   Migration 004 joined comments to comment_closure in the same FROM clause as
--   the count aggregates:
--
--     LEFT JOIN comments c        ON c.story_id = s.id
--     LEFT JOIN comment_closure cc ON cc.ancestor_id = c.id
--
--   comment_closure stores one row per ancestor-descendant pair, so a comment
--   with 40 descendants appears in 41 joined rows. COUNT(c.id) therefore counted
--   joined rows rather than comments, inflating comment_count and
--   top_level_count. Observed on live data: a story with 282 comments reported
--   comment_count 1062 and top_level_count 284.
--
--   participant_count (COUNT DISTINCT) and max_depth (MAX) were unaffected,
--   since neither is sensitive to duplicated rows.
--
-- Fix:
--   Pre-aggregate the comment counts and the depth maximum in separate
--   subqueries, so the closure fan-out cannot multiply the comment rows.
--
-- Column names, order, and types are unchanged; no application code changes.

BEGIN;

DROP MATERIALIZED VIEW IF EXISTS story_metrics;

CREATE MATERIALIZED VIEW story_metrics AS
SELECT
  s.id AS story_id,
  s.title,
  s.score,
  s.descendants,
  s.time_unix,
  COALESCE(cs.comment_count, 0)     AS comment_count,
  COALESCE(cs.top_level_count, 0)   AS top_level_count,
  COALESCE(cs.participant_count, 0) AS participant_count,
  COALESCE(d.max_depth, 0)          AS max_depth
FROM stories s
LEFT JOIN (
  SELECT story_id,
         COUNT(*)                                          AS comment_count,
         COUNT(*) FILTER (WHERE parent_comment_id IS NULL) AS top_level_count,
         COUNT(DISTINCT by_user_id)
           FILTER (WHERE by_user_id IS NOT NULL)           AS participant_count
  FROM comments
  WHERE is_deleted = FALSE
  GROUP BY story_id
) cs ON cs.story_id = s.id
LEFT JOIN (
  -- No is_deleted filter here: migration 004 applied none to the depth join,
  -- and max_depth was already correct. Preserved as-is.
  SELECT cm.story_id, MAX(cc.depth) AS max_depth
  FROM comments cm
  JOIN comment_closure cc ON cc.ancestor_id = cm.id
  GROUP BY cm.story_id
) d ON d.story_id = s.id;

-- Required by silverWorker.ts, which runs REFRESH MATERIALIZED VIEW
-- CONCURRENTLY after each transform job. PostgreSQL rejects a concurrent
-- refresh on a view with no unique index, and dropping the view above also
-- dropped the index created in migration 004.
CREATE UNIQUE INDEX IF NOT EXISTS idx_story_metrics_story_id ON story_metrics(story_id);

COMMIT;
