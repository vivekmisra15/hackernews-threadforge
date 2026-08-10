import { Job, Worker } from "bullmq";
import { Pool, PoolClient } from "pg";

import { TransformJob } from "../ingestion/types";
import { logger } from "../lib/logger";
import { buildClosureRows } from "./closureBuilder";
import { parseHnItem, ParsedComment, ParsedStory } from "./hnItemParser";

/**
 * createSilverWorker
 *
 * Consumes TransformJob messages from the "hn-transform" queue.
 * Each job carries the storyId and the full list of item IDs fetched during
 * Bronze ingestion for that story.
 *
 * Processing order:
 *   1. Read all matching raw_responses from PostgreSQL.
 *   2. Parse each payload into a typed ParsedStory | ParsedComment.
 *   3. Upsert users encountered (stories and comments both carry an author).
 *   4. Upsert the story record.
 *   5. Sort comments into BFS (breadth-first) order so parents are always
 *      written before their children — required for closure table integrity.
 *   6. Upsert each comment and build its closure rows within a single
 *      serialisable transaction.
 *
 * All database operations use INSERT … ON CONFLICT DO UPDATE / DO NOTHING,
 * making the entire job idempotent: re-running it for the same story is safe.
 */
export function createSilverWorker(
  connection: { host: string; port: number },
  pool: Pool,
  concurrency: number
): Worker<TransformJob> {
  return new Worker<TransformJob>(
    "hn-transform",
    async (job: Job<TransformJob>) => {
      const { storyId, itemIds } = job.data;

      const { rows } = await pool.query<{ item_id: number; payload: unknown }>(
        `SELECT item_id, payload
         FROM   raw_responses
         WHERE  item_id = ANY($1::bigint[])
         ORDER  BY id ASC`,
        [itemIds]
      );

      if (rows.length === 0) {
        return { skipped: true, reason: "no-raw-responses-found", storyId };
      }

      const stories: ParsedStory[] = [];
      const comments: ParsedComment[] = [];

      for (const row of rows) {
        const parsed = parseHnItem(row.payload, storyId);
        if (!parsed) continue;
        if (parsed.type === "story") {
          stories.push(parsed);
        } else {
          comments.push(parsed);
        }
      }

      const sortedComments = sortCommentsBfs(comments, storyId);

      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        for (const story of stories) {
          await upsertUser(client, story.by);
          await upsertStory(client, story);
        }

        for (const comment of sortedComments) {
          await upsertUser(client, comment.by);
          // Top-level comments have parentId === storyId; resolve to null so
          // comments.parent_comment_id is NULL for thread roots.
          const parentCommentId =
            comment.parentId === storyId ? null : comment.parentId;
          await upsertComment(client, comment, parentCommentId);
          await buildClosureRows(client, comment.id, parentCommentId);
        }

        await client.query("COMMIT");

        // Refresh materialized view outside transaction so Silver data is
        // committed even if the refresh fails.
        try {
          await pool.query(
            "REFRESH MATERIALIZED VIEW CONCURRENTLY story_metrics"
          );
        } catch (refreshErr) {
          logger.error({ storyId, err: (refreshErr as Error).message }, "story_metrics refresh failed");
        }

        return {
          processed: true,
          storyId,
          storiesCount: stories.length,
          commentsCount: sortedComments.length
        };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    { connection, concurrency }
  );
}

/**
 * sortCommentsBfs
 *
 * Returns comments sorted in breadth-first order relative to the story root,
 * so that every parent comment is positioned before its children.
 * O(n) using a children-by-parent index.
 */
export function sortCommentsBfs(comments: ParsedComment[], storyId: number): ParsedComment[] {
  const byId = new Map(comments.map((c) => [c.id, c]));

  // Build children index
  const childrenByParent = new Map<number, ParsedComment[]>();
  for (const c of comments) {
    const key = c.parentId ?? -1;
    const siblings = childrenByParent.get(key) ?? [];
    siblings.push(c);
    childrenByParent.set(key, siblings);
  }

  const result: ParsedComment[] = [];
  const queue: ParsedComment[] = [];
  const enqueued = new Set<number>();

  // Seed queue with thread roots: comments whose parent is the story or unknown
  for (const c of comments) {
    if (c.parentId === storyId || c.parentId === null || !byId.has(c.parentId)) {
      queue.push(c);
      enqueued.add(c.id);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    result.push(current);
    for (const child of childrenByParent.get(current.id) ?? []) {
      if (!enqueued.has(child.id)) {
        queue.push(child);
        enqueued.add(child.id);
      }
    }
  }

  // Append any orphans caused by data quality issues
  for (const c of comments) {
    if (!enqueued.has(c.id)) {
      result.push(c);
    }
  }

  return result;
}

async function upsertUser(client: PoolClient, hnUserId: string | null): Promise<void> {
  if (!hnUserId) return;
  await client.query(
    `INSERT INTO users (hn_user_id, updated_at)
     VALUES ($1, NOW())
     ON CONFLICT (hn_user_id) DO UPDATE SET updated_at = EXCLUDED.updated_at`,
    [hnUserId]
  );
}

async function upsertStory(client: PoolClient, story: ParsedStory): Promise<void> {
  let byUserId: number | null = null;
  if (story.by) {
    const { rows } = await client.query<{ id: number }>(
      `SELECT id FROM users WHERE hn_user_id = $1`,
      [story.by]
    );
    byUserId = rows[0]?.id ?? null;
  }

  await client.query(
    `INSERT INTO stories
       (id, by_user_id, title, url, score, descendants, time_unix,
        is_deleted, is_dead, last_seen_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
     ON CONFLICT (id) DO UPDATE SET
       by_user_id   = EXCLUDED.by_user_id,
       title        = EXCLUDED.title,
       url          = EXCLUDED.url,
       score        = EXCLUDED.score,
       descendants  = EXCLUDED.descendants,
       time_unix    = EXCLUDED.time_unix,
       is_deleted   = EXCLUDED.is_deleted,
       is_dead      = EXCLUDED.is_dead,
       last_seen_at = NOW(),
       updated_at   = NOW()`,
    [
      story.id,
      byUserId,
      story.title,
      story.url,
      story.score,
      story.descendants,
      story.timeUnix,
      story.isDeleted,
      story.isDead
    ]
  );
}

async function upsertComment(
  client: PoolClient,
  comment: ParsedComment,
  parentCommentId: number | null
): Promise<void> {
  let byUserId: number | null = null;
  if (comment.by) {
    const { rows } = await client.query<{ id: number }>(
      `SELECT id FROM users WHERE hn_user_id = $1`,
      [comment.by]
    );
    byUserId = rows[0]?.id ?? null;
  }

  await client.query(
    `INSERT INTO comments
       (id, story_id, parent_comment_id, by_user_id, text, time_unix,
        is_deleted, is_dead, last_seen_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
     ON CONFLICT (id) DO UPDATE SET
       parent_comment_id = EXCLUDED.parent_comment_id,
       by_user_id        = EXCLUDED.by_user_id,
       text              = EXCLUDED.text,
       time_unix         = EXCLUDED.time_unix,
       is_deleted        = EXCLUDED.is_deleted,
       is_dead           = EXCLUDED.is_dead,
       last_seen_at      = NOW(),
       updated_at        = NOW()`,
    [
      comment.id,
      comment.storyId,
      parentCommentId,
      byUserId,
      comment.text,
      comment.timeUnix,
      comment.isDeleted,
      comment.isDead
    ]
  );
}
