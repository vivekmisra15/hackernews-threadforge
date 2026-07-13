import { FastifyInstance } from "fastify";

import { AppConfig } from "../config";

export default async function healthRoutes(
  app: FastifyInstance,
  opts: { config: AppConfig }
): Promise<void> {
  app.get("/health", async () => {
    return {
      status: "ok",
      service: "threadforge-backend",
      timestamp: new Date().toISOString()
    };
  });

  app.get("/v1/status", async () => {
    return {
      environment: opts.config.NODE_ENV,
      dependencies: {
        databaseUrlConfigured: Boolean(opts.config.DATABASE_URL),
        redisUrlConfigured: Boolean(opts.config.REDIS_URL)
      }
    };
  });
}
