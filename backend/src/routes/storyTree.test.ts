import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import type { Pool } from "pg";
import type Redis from "ioredis";

import storyTreeRoutes from "./storyTree";
import { registerErrorHandler } from "../errors";
import "../plugins/types";

const storyRow = { id: 1, title: "Test Story", author: "pg", url: "https://x.com", score: 100, descendants: 2, time_unix: 1_000_000 };
const commentRow = { id: 10, parent_comment_id: null, text: "Hello", time_unix: 1_000_001, author: "user1", depth: 0 };

function queuedDb(...results: Array<{ rows: unknown[] }>) {
  const q = [...results];
  return { query: async () => q.shift() ?? { rows: [] } } as unknown as Pool;
}

function makeRedis() {
  const cache = new Map<string, string>();
  return {
    get: async (k: string) => cache.get(k) ?? null,
    set: async (k: string, v: string, ..._: unknown[]) => { cache.set(k, v); return "OK"; },
    ping: async () => "PONG"
  } as unknown as Redis;
}

function buildApp(db: Pool, redis: Redis) {
  const app = Fastify({ logger: false });
  app.decorate("db", db);
  app.decorate("redis", redis);
  registerErrorHandler(app);
  app.register(storyTreeRoutes, { prefix: "/v1" });
  return app;
}

test("GET /v1/story/abc/tree returns 400 for non-numeric id", async () => {
  const res = await buildApp(queuedDb(), makeRedis()).inject({ method: "GET", url: "/v1/story/abc/tree" });
  assert.strictEqual(res.statusCode, 400);
});

test("GET /v1/story/999999999/tree returns 404 when story is not in DB", async () => {
  const res = await buildApp(queuedDb({ rows: [] }), makeRedis()).inject({ method: "GET", url: "/v1/story/999999999/tree" });
  assert.strictEqual(res.statusCode, 404);
});

test("GET /v1/story/1/tree returns assembled tree with story and meta", async () => {
  const db = queuedDb({ rows: [storyRow] }, { rows: [commentRow] });
  const res = await buildApp(db, makeRedis()).inject({ method: "GET", url: "/v1/story/1/tree" });
  assert.strictEqual(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.strictEqual(body.story.id, 1);
  assert.strictEqual(body.meta.totalComments, 1);
  assert.strictEqual(body.tree.length, 1);
});

test("second identical request returns X-Cache: HIT from Redis", async () => {
  const redis = makeRedis();
  const db1 = queuedDb({ rows: [storyRow] }, { rows: [commentRow] });
  const app1 = buildApp(db1, redis);
  const res1 = await app1.inject({ method: "GET", url: "/v1/story/1/tree" });
  assert.strictEqual(res1.headers["x-cache"], "MISS");

  // Second app shares the same redis; DB has no more rows — should hit cache
  const app2 = buildApp(queuedDb(), redis);
  const res2 = await app2.inject({ method: "GET", url: "/v1/story/1/tree" });
  assert.strictEqual(res2.statusCode, 200);
  assert.strictEqual(res2.headers["x-cache"], "HIT");
});

test("maxDepth=0 prunes all children from tree roots", async () => {
  const childComment = { ...commentRow, id: 11, parent_comment_id: 10, depth: 1 };
  const db = queuedDb({ rows: [storyRow] }, { rows: [commentRow, childComment] });
  const res = await buildApp(db, makeRedis()).inject({ method: "GET", url: "/v1/story/1/tree?maxDepth=0" });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(JSON.parse(res.body).tree[0].children.length, 0);
});

test("story with zero comments returns empty tree array", async () => {
  const db = queuedDb({ rows: [storyRow] }, { rows: [] });
  const res = await buildApp(db, makeRedis()).inject({ method: "GET", url: "/v1/story/1/tree" });
  assert.strictEqual(res.statusCode, 200);
  assert.deepStrictEqual(JSON.parse(res.body).tree, []);
});
