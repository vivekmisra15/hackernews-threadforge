import Fastify from "fastify";
import cors from "@fastify/cors";

import { loadConfig } from "./config";
import { getPool, closePool } from "./db/pool";
import { getRedis, closeRedis } from "./redis/client";
import { registerErrorHandler } from "./errors";
import "./plugins/types";
import healthRoutes from "./routes/health";
import storyTreeRoutes from "./routes/storyTree";
import storyMetricsRoutes from "./routes/storyMetrics";
import trendingRoutes from "./routes/trending";

const config = loadConfig();

const app = Fastify({
  logger: {
    level: config.LOG_LEVEL
  }
});

// Decorate with shared clients
const pool = getPool(config);
const redis = getRedis(config);
app.decorate("db", pool);
app.decorate("redis", redis);

// CORS
app.register(cors, { origin: true });

// Error handling
registerErrorHandler(app);

// Routes
app.register(healthRoutes, { config });
app.register(storyTreeRoutes, { prefix: "/v1" });
app.register(storyMetricsRoutes, { prefix: "/v1" });
app.register(trendingRoutes, { prefix: "/v1" });

// Graceful shutdown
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
