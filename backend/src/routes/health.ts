import { FastifyInstance } from "fastify";

import { AppConfig } from "../config";

export default async function healthRoutes(
  app: FastifyInstance,
  opts: { config: AppConfig }
): Promise<void> {
  // Liveness probe — always 200 if the process is alive
  app.get("/health/live", { config: { rateLimit: false } }, async () => ({ status: "ok" }));

  // Readiness probe — checks DB and Redis connectivity before accepting traffic
  app.get("/health/ready", { config: { rateLimit: false } }, async (_request, reply) => {
    const checks: Record<string, string> = {};
    let ready = true;

    try {
      await app.db.query("SELECT 1");
      checks.postgres = "ok";
    } catch {
      checks.postgres = "error";
      ready = false;
    }

    try {
      await app.redis.ping();
      checks.redis = "ok";
    } catch {
      checks.redis = "error";
      ready = false;
    }

    const statusCode = ready ? 200 : 503;
    return reply.status(statusCode).send({
      status: ready ? "ready" : "not_ready",
      checks
    });
  });

  // Backwards-compatible root health endpoint
  app.get("/health", { config: { rateLimit: false } }, async () => ({
    status: "ok",
    service: "threadforge-backend",
    timestamp: new Date().toISOString()
  }));

  app.get("/v1/status", { config: { rateLimit: false } }, async () => ({
    environment: opts.config.NODE_ENV,
    dependencies: {
      databaseUrlConfigured: Boolean(opts.config.DATABASE_URL),
      redisUrlConfigured: Boolean(opts.config.REDIS_URL)
    }
  }));
}
