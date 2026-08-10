import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";

import { AppError } from "../errors";
import { cacheHitsTotal, cacheMissesTotal } from "../lib/metrics";

interface StoryParams {
  id: string;
}

export default async function storyMetricsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: StoryParams }>(
    "/story/:id/metrics",
    async (request: FastifyRequest<{ Params: StoryParams }>, reply: FastifyReply) => {
      const storyId = Number(request.params.id);
      if (!Number.isInteger(storyId) || storyId <= 0) {
        throw new AppError(400, "Story ID must be a positive integer");
      }

      // Check Redis cache
      const cacheKey = `metrics:${storyId}`;
      const cached = await app.redis.get(cacheKey);
      if (cached) {
        cacheHitsTotal.inc({ key_type: "story_metrics" });
        reply.header("X-Cache", "HIT");
        return JSON.parse(cached);
      }

      // Base metrics from materialized view
      const { rows: viewRows } = await app.db.query<{
        story_id: number;
        title: string | null;
        score: number | null;
        descendants: number | null;
        comment_count: string;
        max_depth: number | null;
      }>(
        `SELECT story_id, title, score, descendants, comment_count, max_depth
         FROM story_metrics
         WHERE story_id = $1`,
        [storyId]
      );

      // Fall back to stories table if view is stale / empty
      if (viewRows.length === 0) {
        const { rows: storyRows } = await app.db.query<{ id: number }>(
          `SELECT id FROM stories WHERE id = $1`,
          [storyId]
        );
        if (storyRows.length === 0) {
          throw new AppError(404, `Story ${storyId} not found`);
        }
      }

      const base = viewRows[0] ?? null;

      // Supplemental queries in parallel
      const [participantResult, topLevelResult, depthDistResult] = await Promise.all([
        app.db.query<{ participant_count: string }>(
          `SELECT COUNT(DISTINCT by_user_id) AS participant_count
           FROM comments
           WHERE story_id = $1 AND is_deleted = FALSE AND by_user_id IS NOT NULL`,
          [storyId]
        ),
        app.db.query<{ top_level_count: string }>(
          `SELECT COUNT(*) AS top_level_count
           FROM comments
           WHERE story_id = $1 AND parent_comment_id IS NULL AND is_deleted = FALSE`,
          [storyId]
        ),
        app.db.query<{ depth: number; count: string }>(
          `SELECT
             COALESCE(
               (SELECT MAX(cc.depth) FROM comment_closure cc WHERE cc.descendant_id = c.id),
               0
             )::int AS depth,
             COUNT(*)::int AS count
           FROM comments c
           WHERE c.story_id = $1 AND c.is_deleted = FALSE
           GROUP BY 1
           ORDER BY 1`,
          [storyId]
        )
      ]);

      const response = {
        storyId,
        title: base?.title ?? null,
        score: base?.score ?? null,
        descendants: base?.descendants ?? null,
        commentCount: base ? Number(base.comment_count) : 0,
        topLevelCount: Number(topLevelResult.rows[0]?.top_level_count ?? 0),
        maxDepth: base?.max_depth ?? 0,
        participantCount: Number(participantResult.rows[0]?.participant_count ?? 0),
        depthDistribution: depthDistResult.rows.map((r) => ({
          depth: r.depth,
          count: Number(r.count)
        })),
        fetchedAt: new Date().toISOString()
      };

      // Cache for 2 minutes
      await app.redis.set(cacheKey, JSON.stringify(response), "EX", 120);
      cacheMissesTotal.inc({ key_type: "story_metrics" });
      reply.header("X-Cache", "MISS");

      return response;
    }
  );
}
