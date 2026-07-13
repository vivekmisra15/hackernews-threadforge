BEGIN;

-- Partial index for trending query: active stories sorted by recency
CREATE INDEX IF NOT EXISTS idx_stories_time_unix_active
  ON stories (time_unix DESC)
  WHERE is_deleted = FALSE AND is_dead = FALSE;

-- Replace story_metrics with enriched version including participant_count,
-- top_level_count, and time_unix for cache TTL decisions.
DROP MATERIALIZED VIEW IF EXISTS story_metrics;

CREATE MATERIALIZED VIEW story_metrics AS
SELECT
  s.id AS story_id,
  s.title,
  s.score,
  s.descendants,
  s.time_unix,
  COUNT(c.id) FILTER (WHERE c.is_deleted = FALSE) AS comment_count,
  COUNT(c.id) FILTER (WHERE c.is_deleted = FALSE AND c.parent_comment_id IS NULL) AS top_level_count,
  COUNT(DISTINCT c.by_user_id) FILTER (WHERE c.is_deleted = FALSE AND c.by_user_id IS NOT NULL) AS participant_count,
  COALESCE(MAX(cc.depth), 0) AS max_depth
FROM stories s
LEFT JOIN comments c ON c.story_id = s.id
LEFT JOIN comment_closure cc ON cc.ancestor_id = c.id
GROUP BY s.id, s.title, s.score, s.descendants, s.time_unix;

CREATE UNIQUE INDEX IF NOT EXISTS idx_story_metrics_story_id ON story_metrics(story_id);

COMMIT;
