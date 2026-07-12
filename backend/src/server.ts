import Fastify from "fastify";
import { loadConfig } from "./config";

const config = loadConfig();

const app = Fastify({
  logger: {
    level: config.LOG_LEVEL
  }
});

app.get("/health", async () => {
  return {
    status: "ok",
    service: "threadforge-backend",
    timestamp: new Date().toISOString()
  };
});

app.get("/v1/status", async () => {
  return {
    environment: config.NODE_ENV,
    dependencies: {
      databaseUrlConfigured: Boolean(config.DATABASE_URL),
      redisUrlConfigured: Boolean(config.REDIS_URL)
    }
  };
});

async function start(): Promise<void> {
  try {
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
