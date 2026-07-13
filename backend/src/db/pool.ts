import { Pool } from "pg";

import { AppConfig } from "../config";

let globalPool: Pool | null = null;

export function getPool(config: AppConfig): Pool {
  if (!globalPool) {
    globalPool = new Pool({
      connectionString: config.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000
    });

    globalPool.on("error", (err) => {
      console.error("[pg-pool] unexpected error on idle client", err);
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
