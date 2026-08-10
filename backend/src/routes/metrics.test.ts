import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";

import metricsRoutes from "./metrics";

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(metricsRoutes);
  return app;
}

test("GET /metrics returns 200 with Prometheus content-type", async () => {
  const res = await buildApp().inject({ method: "GET", url: "/metrics" });
  assert.strictEqual(res.statusCode, 200);
  assert.ok(res.headers["content-type"]?.includes("text/plain"), `unexpected: ${res.headers["content-type"]}`);
});

test("GET /metrics body contains expected metric names", async () => {
  const res = await buildApp().inject({ method: "GET", url: "/metrics" });
  assert.ok(res.body.includes("http_requests_total"), "http_requests_total must be present");
  assert.ok(res.body.includes("cache_hits_total"), "cache_hits_total must be present");
  assert.ok(res.body.includes("api_errors_total"), "api_errors_total must be present");
});

test("GET /metrics body contains Node.js default process metrics", async () => {
  const res = await buildApp().inject({ method: "GET", url: "/metrics" });
  assert.ok(res.body.includes("process_cpu"), "process_cpu metrics must be present");
});
