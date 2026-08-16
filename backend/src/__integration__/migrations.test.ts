/**
 * DB integration test — migration correctness.
 * Skips automatically when TEST_DATABASE_URL is not set.
 *
 * Applies all migrations to the target DB and asserts that the expected
 * tables, indexes, constraints, and views are present.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "pg";

const TEST_DB = process.env.TEST_DATABASE_URL;
const skip = !TEST_DB ? "TEST_DATABASE_URL not set — skipping DB integration tests" : false;

const MIGRATION_DIR = resolve(__dirname, "../../../database/migrations");
const MIGRATION_FILES = [
  "001_initial_bronze_silver.sql",
  "002_gold_views.sql",
  "003_refine_constraints.sql",
  "004_gold_enhancements.sql",
  "005_fix_story_metrics_counts.sql"
];

test("integration: all migrations apply without error", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  for (const file of MIGRATION_FILES) {
    const sql = readFileSync(resolve(MIGRATION_DIR, file), "utf8");
    await pool.query(sql);
  }
  await pool.end();
});

test("integration: all expected tables exist after migrations", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  const { rows } = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
  );
  const names = new Set(rows.map(r => r.table_name));
  ["raw_responses", "stories", "comments", "users", "comment_closure", "story_ingestion_runs"].forEach(t => {
    assert.ok(names.has(t), `Table ${t} must exist`);
  });
  await pool.end();
});

test("integration: story_metrics materialized view exists", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  const { rows } = await pool.query<{ matviewname: string }>(
    `SELECT matviewname FROM pg_matviews WHERE schemaname = 'public'`
  );
  assert.ok(rows.some(r => r.matviewname === "story_metrics"), "story_metrics view must exist");
  await pool.end();
});

test("integration: dedup unique constraint exists on raw_responses", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  const { rows } = await pool.query<{ constraint_name: string }>(
    `SELECT constraint_name FROM information_schema.table_constraints
     WHERE table_name = 'raw_responses' AND constraint_type = 'UNIQUE'`
  );
  assert.ok(rows.length > 0, "raw_responses must have at least one UNIQUE constraint");
  await pool.end();
});

test("integration: comment_closure has PK on (ancestor_id, descendant_id)", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  const { rows } = await pool.query<{ constraint_name: string }>(
    `SELECT constraint_name FROM information_schema.table_constraints
     WHERE table_name = 'comment_closure' AND constraint_type = 'PRIMARY KEY'`
  );
  assert.ok(rows.length === 1, "comment_closure must have exactly one PRIMARY KEY");
  await pool.end();
});

/**
 * Regression test for migration 005.
 *
 * Migration 004 joined comments to comment_closure alongside the count
 * aggregates. Because comment_closure holds one row per ancestor-descendant
 * pair, COUNT(c.id) counted joined rows instead of comments, inflating
 * comment_count and top_level_count. On live data a story with 282 comments
 * reported 1062, and its top_level_count (284) exceeded its own total.
 *
 * The seeded thread below deliberately gives one comment several descendants,
 * since the fan-out only appears when a comment has more than one closure row.
 */
test("integration: story_metrics counts are not inflated by the closure join", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });

  // IDs far outside the Hacker News range so they cannot collide with real data.
  const STORY_ID = -9001;
  const C = { root: -9101, replyA: -9102, replyB: -9103, deep: -9104, deleted: -9105 };

  async function cleanup(): Promise<void> {
    await pool.query(`DELETE FROM comment_closure WHERE ancestor_id < 0 OR descendant_id < 0`);
    await pool.query(`DELETE FROM comments WHERE story_id = $1`, [STORY_ID]);
    await pool.query(`DELETE FROM stories WHERE id = $1`, [STORY_ID]);
    await pool.query(`DELETE FROM users WHERE hn_user_id LIKE 'mv-regression-%'`);
  }

  try {
    await cleanup();

    const { rows: userRows } = await pool.query<{ id: string }>(
      `INSERT INTO users (hn_user_id) VALUES ('mv-regression-a'), ('mv-regression-b')
       RETURNING id`
    );
    const [userA, userB] = userRows.map((r) => Number(r.id));

    await pool.query(
      `INSERT INTO stories (id, by_user_id, title, score, descendants, time_unix)
       VALUES ($1, $2, 'MV regression fixture', 1, 4, 1700000000)`,
      [STORY_ID, userA]
    );

    //   root            depth 0, 3 descendants -> 4 closure rows as ancestor
    //   ├── replyA      depth 1
    //   │   └── deep    depth 2
    //   └── replyB      depth 1
    //   deleted         depth 0, excluded from every count
    await pool.query(
      `INSERT INTO comments (id, story_id, parent_comment_id, by_user_id, is_deleted) VALUES
         ($1, $6, NULL, $7, FALSE),
         ($2, $6, $1,   $8, FALSE),
         ($3, $6, $1,   $7, FALSE),
         ($4, $6, $2,   $8, FALSE),
         ($5, $6, NULL, $7, TRUE)`,
      [C.root, C.replyA, C.replyB, C.deep, C.deleted, STORY_ID, userA, userB]
    );

    // Self-references plus every ancestor-descendant pair.
    await pool.query(
      `INSERT INTO comment_closure (ancestor_id, descendant_id, depth) VALUES
         ($1,$1,0), ($2,$2,0), ($3,$3,0), ($4,$4,0), ($5,$5,0),
         ($1,$2,1), ($1,$3,1), ($1,$4,2), ($2,$4,1)`,
      [C.root, C.replyA, C.replyB, C.deep, C.deleted]
    );

    await pool.query(`REFRESH MATERIALIZED VIEW story_metrics`);

    const { rows } = await pool.query<{
      comment_count: string;
      top_level_count: string;
      participant_count: string;
      max_depth: number;
    }>(
      `SELECT comment_count, top_level_count, participant_count, max_depth
       FROM story_metrics WHERE story_id = $1`,
      [STORY_ID]
    );
    assert.equal(rows.length, 1, "seeded story must appear in story_metrics");
    const mv = rows[0];

    // Ground truth, computed without touching comment_closure.
    const { rows: truthRows } = await pool.query<{ comments: string; top_level: string; participants: string }>(
      `SELECT COUNT(*) AS comments,
              COUNT(*) FILTER (WHERE parent_comment_id IS NULL) AS top_level,
              COUNT(DISTINCT by_user_id) FILTER (WHERE by_user_id IS NOT NULL) AS participants
       FROM comments WHERE story_id = $1 AND is_deleted = FALSE`,
      [STORY_ID]
    );
    const truth = truthRows[0];

    assert.equal(mv.comment_count, truth.comments, "comment_count must equal the number of live comments");
    assert.equal(mv.top_level_count, truth.top_level, "top_level_count must equal the number of live top-level comments");
    assert.equal(mv.participant_count, truth.participants, "participant_count must equal the number of distinct authors");

    // The invariant the pre-005 view violated on real data.
    assert.ok(
      Number(mv.top_level_count) <= Number(mv.comment_count),
      "top_level_count can never exceed comment_count"
    );

    // Explicit values, so a future refactor that breaks the fixture is obvious.
    assert.equal(Number(mv.comment_count), 4, "root + replyA + replyB + deep");
    assert.equal(Number(mv.top_level_count), 1, "only root is top-level and not deleted");
    assert.equal(Number(mv.participant_count), 2);
    assert.equal(Number(mv.max_depth), 2, "root -> replyA -> deep");
  } finally {
    await cleanup();
    await pool.query(`REFRESH MATERIALIZED VIEW story_metrics`);
    await pool.end();
  }
});
