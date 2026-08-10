import { Pool } from "pg";

import { WorkerConfig } from "../config";
import { logger } from "../lib/logger";

let globalPool: Pool | null = null;

export function getPool(config: WorkerConfig): Pool {
  if (!globalPool) {
    globalPool = new Pool({
      connectionString: config.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000
    });

    globalPool.on("error", (err) => {
      logger.error({ err }, "pg-pool idle client error");
    });
  }
  return globalPool;
}

export async function closePool(): Promise<void> {
  if (globalPool) {
    await globalPool.end();
    globalPool = null;
  }
}
