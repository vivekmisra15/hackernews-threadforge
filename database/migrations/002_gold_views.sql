BEGIN;

CREATE MATERIALIZED VIEW IF NOT EXISTS story_metrics AS
SELECT
  s.id AS story_id,
  s.title,
  s.score,
  s.descendants,
  COUNT(c.id) FILTER (WHERE c.is_deleted = FALSE) AS comment_count,
  MAX(cc.depth) AS max_depth
FROM stories s
LEFT JOIN comments c ON c.story_id = s.id
LEFT JOIN comment_closure cc ON cc.ancestor_id = c.id
GROUP BY s.id, s.title, s.score, s.descendants;

CREATE UNIQUE INDEX IF NOT EXISTS idx_story_metrics_story_id ON story_metrics(story_id);

COMMIT;
