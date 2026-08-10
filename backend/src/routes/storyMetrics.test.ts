import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import type { Pool } from "pg";
import type Redis from "ioredis";

import storyMetricsRoutes from "./storyMetrics";
import { registerErrorHandler } from "../errors";
import "../plugins/types";

const viewRow = { story_id: 1, title: "Test", score: 100, descendants: 5, comment_count: "5", max_depth: 2 };

function queuedDb(...results: Array<{ rows: unknown[] }>) {
  const q = [...results];
  return { query: async () => q.shift() ?? { rows: [] } } as unknown as Pool;
}

function makeRedis() {
  const cache = new Map<string, string>();
  return {
    get: async (k: string) => cache.get(k) ?? null,
    set: async (k: string, v: string, ..._: unknown[]) => { cache.set(k, v); return "OK"; }
  } as unknown as Redis;
}

function buildApp(db: Pool, redis: Redis) {
  const app = Fastify({ logger: false });
  app.decorate("db", db);
  app.decorate("redis", redis);
  registerErrorHandler(app);
  app.register(storyMetricsRoutes, { prefix: "/v1" });
  return app;
}

// Happy-path DB queue: view → participant → topLevel → depth
function happyDb() {
  return queuedDb(
    { rows: [viewRow] },
    { rows: [{ participant_count: "3" }] },
    { rows: [{ top_level_count: "2" }] },
    { rows: [{ depth: 0, count: "2" }, { depth: 1, count: "3" }] }
  );
}

test("GET /v1/story/abc/metrics returns 400 for non-numeric id", async () => {
  const res = await buildApp(queuedDb(), makeRedis()).inject({ method: "GET", url: "/v1/story/abc/metrics" });
  assert.strictEqual(res.statusCode, 400);
});

test("GET /v1/story/999/metrics returns 404 when story not in view or stories table", async () => {
  // view empty → stories table also empty → 404
  const db = queuedDb({ rows: [] }, { rows: [] });
  const res = await buildApp(db, makeRedis()).inject({ method: "GET", url: "/v1/story/999/metrics" });
  assert.strictEqual(res.statusCode, 404);
});

test("GET /v1/story/1/metrics returns 200 with all expected fields", async () => {
  const res = await buildApp(happyDb(), makeRedis()).inject({ method: "GET", url: "/v1/story/1/metrics" });
  assert.strictEqual(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok("storyId" in body);
  assert.ok("commentCount" in body);
  assert.ok("participantCount" in body);
  assert.ok("depthDistribution" in body);
  assert.strictEqual(body.participantCount, 3);
});

test("depthDistribution is an array sorted by depth", async () => {
  const res = await buildApp(happyDb(), makeRedis()).inject({ method: "GET", url: "/v1/story/1/metrics" });
  const { depthDistribution } = JSON.parse(res.body);
  assert.ok(Array.isArray(depthDistribution));
  assert.strictEqual(depthDistribution[0].depth, 0);
  assert.strictEqual(depthDistribution[1].depth, 1);
});

test("second request returns X-Cache: HIT", async () => {
  const redis = makeRedis();
  const app1 = buildApp(happyDb(), redis);
  const res1 = await app1.inject({ method: "GET", url: "/v1/story/1/metrics" });
  assert.strictEqual(res1.headers["x-cache"], "MISS");

  const app2 = buildApp(queuedDb(), redis);
  const res2 = await app2.inject({ method: "GET", url: "/v1/story/1/metrics" });
  assert.strictEqual(res2.statusCode, 200);
  assert.strictEqual(res2.headers["x-cache"], "HIT");
});
