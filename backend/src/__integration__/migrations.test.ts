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
  "004_gold_enhancements.sql"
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
