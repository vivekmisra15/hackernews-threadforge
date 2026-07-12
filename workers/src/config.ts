import { z } from "zod";

const WorkerEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1).default("postgres://postgres:postgres@localhost:5432/threadforge"),
  REDIS_HOST: z.string().default("127.0.0.1"),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  INGESTION_CONCURRENCY: z.coerce.number().int().positive().default(8),
  INGESTION_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  INGESTION_RETRY_LIMIT: z.coerce.number().int().positive().default(5),
  INGESTION_BACKOFF_BASE_MS: z.coerce.number().int().positive().default(400),
  INGESTION_BACKOFF_MAX_MS: z.coerce.number().int().positive().default(8000),
  HN_BASE_URL: z.string().url().default("https://hacker-news.firebaseio.com/v0")
});

export type WorkerConfig = z.infer<typeof WorkerEnvSchema>;

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return WorkerEnvSchema.parse(env);
}
