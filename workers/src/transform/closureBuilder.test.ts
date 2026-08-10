/**
 * DB integration test — closure table SQL behaviour.
 * Skips automatically when TEST_DATABASE_URL is not set.
 *
 * Runs each case inside a rolled-back transaction so the DB is left clean.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Pool, PoolClient } from "pg";

import { buildClosureRows } from "./closureBuilder";

const TEST_DB = process.env.TEST_DATABASE_URL;
const skip = !TEST_DB ? "TEST_DATABASE_URL not set — skipping DB integration tests" : false;

// Unique IDs to avoid conflicts with real data across test runs
const USER_ID_HN  = "integration-test-user";
const STORY_ID    = 9_000_001;
const ROOT_CMT    = 9_000_002;
const CHILD_CMT   = 9_000_003;
const GRANDCHILD  = 9_000_004;

async function withRollback(pool: Pool, fn: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await fn(client);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

async function seed(client: PoolClient): Promise<void> {
  await client.query(`INSERT INTO users (hn_user_id) VALUES ($1) ON CONFLICT (hn_user_id) DO NOTHING`, [USER_ID_HN]);
  const { rows } = await client.query<{ id: number }>(`SELECT id FROM users WHERE hn_user_id = $1`, [USER_ID_HN]);
  const userId = rows[0].id;
  await client.query(`INSERT INTO stories (id, by_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [STORY_ID, userId]);
  await client.query(`INSERT INTO comments (id, story_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [ROOT_CMT, STORY_ID]);
  await client.query(`INSERT INTO comments (id, story_id, parent_comment_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [CHILD_CMT, STORY_ID, ROOT_CMT]);
  await client.query(`INSERT INTO comments (id, story_id, parent_comment_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [GRANDCHILD, STORY_ID, CHILD_CMT]);
}

test("integration: root comment gets only a self-reference row", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  await withRollback(pool, async (client) => {
    await seed(client);
    await buildClosureRows(client, ROOT_CMT, null);
    const { rows } = await client.query(`SELECT * FROM comment_closure WHERE descendant_id = $1`, [ROOT_CMT]);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].ancestor_id, ROOT_CMT);
    assert.strictEqual(rows[0].depth, 0);
  });
  await pool.end();
});

test("integration: child inherits parent closure row with depth+1", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  await withRollback(pool, async (client) => {
    await seed(client);
    await buildClosureRows(client, ROOT_CMT, null);
    await buildClosureRows(client, CHILD_CMT, ROOT_CMT);
    const { rows } = await client.query(
      `SELECT * FROM comment_closure WHERE descendant_id = $1 ORDER BY depth`,
      [CHILD_CMT]
    );
    // Expect: (CHILD→CHILD, 0) and (ROOT→CHILD, 1)
    assert.strictEqual(rows.length, 2);
    assert.ok(rows.some((r: Record<string, unknown>) => r.ancestor_id === CHILD_CMT && r.depth === 0));
    assert.ok(rows.some((r: Record<string, unknown>) => r.ancestor_id === ROOT_CMT && r.depth === 1));
  });
  await pool.end();
});

test("integration: grandchild accumulates three ancestry rows", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  await withRollback(pool, async (client) => {
    await seed(client);
    await buildClosureRows(client, ROOT_CMT, null);
    await buildClosureRows(client, CHILD_CMT, ROOT_CMT);
    await buildClosureRows(client, GRANDCHILD, CHILD_CMT);
    const { rows } = await client.query(
      `SELECT depth FROM comment_closure WHERE descendant_id = $1 ORDER BY depth`,
      [GRANDCHILD]
    );
    assert.strictEqual(rows.length, 3);
    assert.deepStrictEqual(rows.map((r: Record<string, unknown>) => r.depth), [0, 1, 2]);
  });
  await pool.end();
});

test("integration: idempotent re-run produces no duplicate rows", { skip }, async () => {
  const pool = new Pool({ connectionString: TEST_DB });
  await withRollback(pool, async (client) => {
    await seed(client);
    await buildClosureRows(client, ROOT_CMT, null);
    await buildClosureRows(client, ROOT_CMT, null); // second call, same args
    const { rows } = await client.query(`SELECT * FROM comment_closure WHERE descendant_id = $1`, [ROOT_CMT]);
    assert.strictEqual(rows.length, 1);
  });
  await pool.end();
});
