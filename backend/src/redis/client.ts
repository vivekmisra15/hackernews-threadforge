import Redis from "ioredis";

import { AppConfig } from "../config";
import { logger } from "../lib/logger";

let redis: Redis | null = null;

export function getRedis(config: AppConfig): Redis {
  if (!redis) {
    redis = new Redis(config.REDIS_URL, {
      maxRetriesPerRequest: 3,
      lazyConnect: true
    });

    redis.on("error", (err) => {
      logger.error({ err }, "redis connection error");
    });
  }
  return redis;
}

export async function closeRedis(): Promise<void> {
  if (redis) {
    await redis.quit();
    redis = null;
  }
}
