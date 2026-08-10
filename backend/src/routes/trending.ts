import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";

import { cacheHitsTotal, cacheMissesTotal } from "../lib/metrics";

interface TrendingQuery {
  limit?: string;
  offset?: string;
}

export default async function trendingRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: TrendingQuery }>(
    "/analytics/trending",
    async (request: FastifyRequest<{ Querystring: TrendingQuery }>, reply: FastifyReply) => {
      const limit = Math.min(Math.max(Number(request.query.limit) || 20, 1), 100);
      const offset = Math.max(Number(request.query.offset) || 0, 0);

      // Check Redis cache
      const cacheKey = `trending:${limit}:${offset}`;
      const cached = await app.redis.get(cacheKey);
      if (cached) {
        cacheHitsTotal.inc({ key_type: "trending" });
        reply.header("X-Cache", "HIT");
        return JSON.parse(cached);
      }

      // Fetch one extra row to determine hasMore
      const { rows } = await app.db.query<{
        id: number;
        title: string | null;
        url: string | null;
        score: number | null;
        descendants: number | null;
        time_unix: number | null;
        author: string | null;
        trend_score: number;
      }>(
        `SELECT
           s.id, s.title, s.url, s.score, s.descendants, s.time_unix,
           u.hn_user_id AS author,
           s.score / POWER(
             EXTRACT(EPOCH FROM (NOW() - TO_TIMESTAMP(s.time_unix))) / 3600.0 + 2,
             1.5
           ) AS trend_score
         FROM stories s
         LEFT JOIN users u ON u.id = s.by_user_id
         WHERE s.time_unix > EXTRACT(EPOCH FROM (NOW() - INTERVAL '48 hours'))
           AND s.is_deleted = FALSE
           AND s.is_dead = FALSE
         ORDER BY trend_score DESC
         LIMIT $1 OFFSET $2`,
        [limit + 1, offset]
      );

      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit);

      const response = {
        trending: items.map((row, i) => ({
          id: row.id,
          title: row.title,
          author: row.author,
          url: row.url,
          score: row.score,
          descendants: row.descendants,
          timeUnix: row.time_unix,
          trendScore: Number(Number(row.trend_score).toFixed(4)),
          rank: offset + i + 1
        })),
        pagination: {
          limit,
          offset,
          hasMore
        },
        fetchedAt: new Date().toISOString()
      };

      // Cache for 5 minutes
      await app.redis.set(cacheKey, JSON.stringify(response), "EX", 300);
      cacheMissesTotal.inc({ key_type: "trending" });
      reply.header("X-Cache", "MISS");

      return response;
    }
  );
}
