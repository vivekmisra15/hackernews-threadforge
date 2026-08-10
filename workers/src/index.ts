import { Queue } from "bullmq";

import { loadWorkerConfig } from "./config";
import { getPool, closePool } from "./db/pool";
import { HnTreeFetcher } from "./ingestion/fetchTree";
import { InMemoryIdempotencyStore } from "./ingestion/idempotencyStore";
import { logger } from "./lib/logger";
import { PgRawResponseSink } from "./ingestion/pgRawSink";
import { IngestionJob, TransformJob } from "./ingestion/types";
import { createSilverWorker } from "./transform/silverWorker";
import { Worker } from "bullmq";

const config = loadWorkerConfig();
const pool = getPool(config);
const connection = { host: config.REDIS_HOST, port: config.REDIS_PORT };

// ── Queues ─────────────────────────────────────────────────────────────────
const ingestionQueue = new Queue<IngestionJob>("hn-ingestion", { connection });
const transformQueue = new Queue<TransformJob>("hn-transform", { connection });

// ── Shared state ───────────────────────────────────────────────────────────
const idempotency = new InMemoryIdempotencyStore();

// ── Bronze ingestion worker ────────────────────────────────────────────────
const ingestionWorker = new Worker<IngestionJob>(
  "hn-ingestion",
  async (job) => {
    const idempotencyKey = `${job.data.runId}:${job.data.storyId}:ingest-story-tree`;

    if (await idempotency.has(idempotencyKey)) {
      return { skipped: true, reason: "idempotency-key-already-seen" };
    }
    await idempotency.set(idempotencyKey, 24 * 60 * 60);

    const sink = new PgRawResponseSink(pool);
    const fetcher = new HnTreeFetcher(config, sink);
    const result = await fetcher.fetchStoryTree(job.data.storyId);

    // Emit one Silver transform job per story tree
    await transformQueue.add(
      `transform:${job.data.storyId}`,
      {
        runId: job.data.runId,
        storyId: job.data.storyId,
        itemIds: result.visitedItemIds
      },
      {
        removeOnComplete: true,
        attempts: 3,
        backoff: { type: "exponential", delay: 1_000 }
      }
    );

    return {
      skipped: false,
      storyId: job.data.storyId,
      totalFetched: result.totalFetched
    };
  },
  { connection, concurrency: config.INGESTION_CONCURRENCY }
);

// ── Silver transform worker ────────────────────────────────────────────────
const silverWorker = createSilverWorker(connection, pool, config.INGESTION_CONCURRENCY);

// ── Event logging ──────────────────────────────────────────────────────────
ingestionWorker.on("completed", (job, result) => {
  logger.info({ jobId: job?.id, result }, "ingestion-worker completed");
});
ingestionWorker.on("failed", (job, error) => {
  logger.error({ jobId: job?.id, err: error.message }, "ingestion-worker failed");
});

silverWorker.on("completed", (job, result) => {
  logger.info({ jobId: job?.id, result }, "silver-worker completed");
});
silverWorker.on("failed", (job, error) => {
  logger.error({ jobId: job?.id, err: error.message }, "silver-worker failed");
});

// ── Graceful shutdown ──────────────────────────────────────────────────────
async function shutdown(): Promise<void> {
  await ingestionWorker.close();
  await silverWorker.close();
  await closePool();
}

process.once("SIGINT", () => { void shutdown().then(() => process.exit(0)); });
process.once("SIGTERM", () => { void shutdown().then(() => process.exit(0)); });

// ── Bootstrap: enqueue a sample story ─────────────────────────────────────
async function bootstrap(): Promise<void> {
  const runId = `bootstrap-${Date.now()}`;
  await ingestionQueue.add(
    "ingest-story-example",
    { runId, storyId: 1, reason: "manual" },
    {
      removeOnComplete: true,
      attempts: config.INGESTION_RETRY_LIMIT,
      backoff: { type: "exponential", delay: config.INGESTION_BACKOFF_BASE_MS }
    }
  );
  logger.info({ runId, storyId: 1 }, "bootstrap ingestion job enqueued");
}

void bootstrap();
