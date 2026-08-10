import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";

import { loadConfig } from "./config";
import { getPool, closePool } from "./db/pool";
import { getRedis, closeRedis } from "./redis/client";
import { registerErrorHandler } from "./errors";
import { httpRequestDuration, httpRequestsTotal } from "./lib/metrics";
import "./plugins/types";
import healthRoutes from "./routes/health";
import metricsRoutes from "./routes/metrics";
import storyTreeRoutes from "./routes/storyTree";
import storyMetricsRoutes from "./routes/storyMetrics";
import trendingRoutes from "./routes/trending";

const config = loadConfig();

const app = Fastify({
  logger: {
    level: config.LOG_LEVEL
  },
  genReqId: () => crypto.randomUUID()
});

const pool = getPool(config);
const redis = getRedis(config);
app.decorate("db", pool);
app.decorate("redis", redis);

// CORS
app.register(cors, { origin: true });

// Rate limiting — Gold API endpoints share a 120 req/min global limit
app.register(rateLimit, {
  global: true,
  max: 120,
  timeWindow: "1 minute",
  skipOnError: true
});

// Emit Prometheus metrics on every completed request
app.addHook("onResponse", (request, reply, done) => {
  const route = request.routeOptions?.url ?? request.url;
  const labels = {
    method: request.method,
    route,
    status_code: String(reply.statusCode)
  };
  httpRequestDuration.observe(labels, reply.elapsedTime / 1000);
  httpRequestsTotal.inc(labels);
  done();
});

// Forward Fastify request ID as a correlation header on every response
app.addHook("onSend", (_request, reply, payload, done) => {
  reply.header("X-Request-Id", _request.id);
  done(null, payload);
});

// Error handling
registerErrorHandler(app);

// Infrastructure routes (no /v1 prefix, excluded from rate-limit scope)
app.register(healthRoutes, { config });
app.register(metricsRoutes);

// Gold API routes
app.register(storyTreeRoutes, { prefix: "/v1" });
app.register(storyMetricsRoutes, { prefix: "/v1" });
app.register(trendingRoutes, { prefix: "/v1" });

async function shutdown(): Promise<void> {
  app.log.info("shutting down…");
  await app.close();
  await closePool();
  await closeRedis();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

async function start(): Promise<void> {
  try {
    await redis.connect();
    await app.listen({
      host: config.HOST,
      port: config.PORT
    });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

void start();
