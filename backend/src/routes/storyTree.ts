import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";

import { AppError } from "../errors";
import { assembleTree, FlatComment } from "../lib/treeAssembler";
import { cacheHitsTotal, cacheMissesTotal } from "../lib/metrics";

interface StoryParams {
  id: string;
}

interface TreeQuery {
  maxDepth?: string;
}

export default async function storyTreeRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: StoryParams; Querystring: TreeQuery }>(
    "/story/:id/tree",
    async (request: FastifyRequest<{ Params: StoryParams; Querystring: TreeQuery }>, reply: FastifyReply) => {
      const storyId = Number(request.params.id);
      if (!Number.isInteger(storyId) || storyId <= 0) {
        throw new AppError(400, "Story ID must be a positive integer");
      }

      const maxDepth = request.query.maxDepth !== undefined
        ? Number(request.query.maxDepth)
        : undefined;
      if (maxDepth !== undefined && (!Number.isInteger(maxDepth) || maxDepth < 0)) {
        throw new AppError(400, "maxDepth must be a non-negative integer");
      }

      // Check Redis cache
      const cacheKey = `tree:${storyId}${maxDepth !== undefined ? `:d${maxDepth}` : ""}`;
      const cached = await app.redis.get(cacheKey);
      if (cached) {
        cacheHitsTotal.inc({ key_type: "story_tree" });
        reply.header("X-Cache", "HIT");
        return JSON.parse(cached);
      }

      // Fetch story
      const { rows: storyRows } = await app.db.query<{
        id: number;
        title: string | null;
        url: string | null;
        score: number | null;
        descendants: number | null;
        time_unix: number | null;
        author: string | null;
      }>(
        `SELECT s.id, s.title, s.url, s.score, s.descendants, s.time_unix,
                u.hn_user_id AS author
         FROM stories s
         LEFT JOIN users u ON u.id = s.by_user_id
         WHERE s.id = $1`,
        [storyId]
      );

      if (storyRows.length === 0) {
        throw new AppError(404, `Story ${storyId} not found`);
      }

      const story = storyRows[0];

      // Fetch flat comments with depth from closure table
      const { rows: commentRows } = await app.db.query<FlatComment>(
        `SELECT c.id, c.parent_comment_id, c.text, c.time_unix,
                u.hn_user_id AS author,
                COALESCE(
                  (SELECT MAX(cc.depth) FROM comment_closure cc WHERE cc.descendant_id = c.id),
                  0
                )::int AS depth
         FROM comments c
         LEFT JOIN users u ON u.id = c.by_user_id
         WHERE c.story_id = $1 AND c.is_deleted = FALSE
         ORDER BY c.time_unix ASC`,
        [storyId]
      );

      const { roots, totalComments, maxTreeDepth } = assembleTree(commentRows, maxDepth);

      const response = {
        story: {
          id: story.id,
          title: story.title,
          author: story.author,
          url: story.url,
          score: story.score,
          descendants: story.descendants,
          timeUnix: story.time_unix
        },
        tree: roots,
        meta: {
          totalComments,
          maxDepth: maxTreeDepth,
          fetchedAt: new Date().toISOString()
        }
      };

      // Cache with TTL based on story age
      const ttl = getTreeCacheTtl(story.time_unix);
      await app.redis.set(cacheKey, JSON.stringify(response), "EX", ttl);
      cacheMissesTotal.inc({ key_type: "story_tree" });
      reply.header("X-Cache", "MISS");

      return response;
    }
  );
}

function getTreeCacheTtl(timeUnix: number | null): number {
  if (!timeUnix) return 300; // 5 min default
  const ageHours = (Date.now() / 1000 - timeUnix) / 3600;
  if (ageHours < 24) return 60;       // < 24h: 1 min
  if (ageHours < 168) return 300;     // 1-7 days: 5 min
  return 1800;                         // > 7 days: 30 min
}
