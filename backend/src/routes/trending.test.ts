import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import type { Pool } from "pg";
import type Redis from "ioredis";

import trendingRoutes from "./trending";
import { registerErrorHandler } from "../errors";
import "../plugins/types";

const trendingRow = { id: 1, title: "Cool Post", author: "user1", url: "https://x.com", score: 200, descendants: 50, time_unix: Math.floor(Date.now() / 1000) - 3600, trend_score: 12.3456 };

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
  app.register(trendingRoutes, { prefix: "/v1" });
  return app;
}

test("GET /v1/analytics/trending returns 200 with trending array and pagination", async () => {
  const db = queuedDb({ rows: [trendingRow] }); // 1 row, limit+1=21 requested so hasMore=false
  const res = await buildApp(db, makeRedis()).inject({ method: "GET", url: "/v1/analytics/trending" });
  assert.strictEqual(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok(Array.isArray(body.trending));
  assert.ok("pagination" in body);
  assert.ok("fetchedAt" in body);
});

test("returns empty array and hasMore=false when no stories match", async () => {
  const db = queuedDb({ rows: [] });
  const res = await buildApp(db, makeRedis()).inject({ method: "GET", url: "/v1/analytics/trending" });
  const body = JSON.parse(res.body);
  assert.deepStrictEqual(body.trending, []);
  assert.strictEqual(body.pagination.hasMore, false);
});

test("hasMore is true when DB returns more rows than the limit", async () => {
  // limit defaults to 20; return 21 rows to signal hasMore
  const rows = Array.from({ length: 21 }, (_, i) => ({ ...trendingRow, id: i + 1 }));
  const db = queuedDb({ rows });
  const res = await buildApp(db, makeRedis()).inject({ method: "GET", url: "/v1/analytics/trending" });
  const body = JSON.parse(res.body);
  assert.strictEqual(body.pagination.hasMore, true);
  assert.strictEqual(body.trending.length, 20);
});

test("limit param is respected", async () => {
  const db = queuedDb({ rows: [trendingRow] });
  const res = await buildApp(db, makeRedis()).inject({ method: "GET", url: "/v1/analytics/trending?limit=5" });
  assert.strictEqual(JSON.parse(res.body).pagination.limit, 5);
});

test("second request returns X-Cache: HIT", async () => {
  const redis = makeRedis();
  const app1 = buildApp(queuedDb({ rows: [trendingRow] }), redis);
  const res1 = await app1.inject({ method: "GET", url: "/v1/analytics/trending" });
  assert.strictEqual(res1.headers["x-cache"], "MISS");

  const app2 = buildApp(queuedDb(), redis);
  const res2 = await app2.inject({ method: "GET", url: "/v1/analytics/trending" });
  assert.strictEqual(res2.statusCode, 200);
  assert.strictEqual(res2.headers["x-cache"], "HIT");
});
