import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import type { Pool } from "pg";
import type Redis from "ioredis";

import healthRoutes from "./health";
import { registerErrorHandler } from "../errors";
import { loadConfig } from "../config";
import "../plugins/types";

const config = loadConfig();

function buildApp(opts: { dbFails?: boolean; redisFails?: boolean } = {}) {
  const app = Fastify({ logger: false });
  app.decorate("db", {
    query: async () => {
      if (opts.dbFails) throw new Error("DB unavailable");
      return { rows: [] };
    }
  } as unknown as Pool);
  app.decorate("redis", {
    ping: async () => { if (opts.redisFails) throw new Error("Redis unavailable"); return "PONG"; },
    get: async () => null,
    set: async () => "OK"
  } as unknown as Redis);
  registerErrorHandler(app);
  app.register(healthRoutes, { config });
  return app;
}

test("GET /health/live returns 200 always", async () => {
  const res = await buildApp().inject({ method: "GET", url: "/health/live" });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(JSON.parse(res.body).status, "ok");
});

test("GET /health/ready returns 200 and ready status when both deps pass", async () => {
  const res = await buildApp().inject({ method: "GET", url: "/health/ready" });
  assert.strictEqual(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.strictEqual(body.status, "ready");
  assert.strictEqual(body.checks.postgres, "ok");
  assert.strictEqual(body.checks.redis, "ok");
});

test("GET /health/ready returns 503 when DB query fails", async () => {
  const res = await buildApp({ dbFails: true }).inject({ method: "GET", url: "/health/ready" });
  assert.strictEqual(res.statusCode, 503);
  assert.strictEqual(JSON.parse(res.body).checks.postgres, "error");
});

test("GET /health/ready returns 503 when Redis ping fails", async () => {
  const res = await buildApp({ redisFails: true }).inject({ method: "GET", url: "/health/ready" });
  assert.strictEqual(res.statusCode, 503);
  assert.strictEqual(JSON.parse(res.body).checks.redis, "error");
});

test("GET /health returns backwards-compatible shape with service and timestamp", async () => {
  const res = await buildApp().inject({ method: "GET", url: "/health" });
  assert.strictEqual(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok("service" in body);
  assert.ok("timestamp" in body);
});

test("GET /v1/status returns environment and dependency config flags", async () => {
  const res = await buildApp().inject({ method: "GET", url: "/v1/status" });
  assert.strictEqual(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok("environment" in body);
  assert.ok("dependencies" in body);
});
