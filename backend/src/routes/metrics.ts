import { FastifyInstance } from "fastify";

import { register } from "../lib/metrics";

export default async function metricsRoutes(app: FastifyInstance): Promise<void> {
  // Prometheus scrape endpoint — not prefixed with /v1 intentionally
  app.get("/metrics", { config: { rateLimit: false } }, async (_request, reply) => {
    reply.header("Content-Type", register.contentType);
    return register.metrics();
  });
}
