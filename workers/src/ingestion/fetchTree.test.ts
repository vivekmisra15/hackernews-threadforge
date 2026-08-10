import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { HnTreeFetcher } from "./fetchTree";
import type { WorkerConfig } from "../config";
import type { RawApiResponseRecord } from "./types";

const testConfig: WorkerConfig = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://x:x@localhost/x",
  REDIS_HOST: "localhost",
  REDIS_PORT: 6379,
  INGESTION_CONCURRENCY: 5,
  INGESTION_TIMEOUT_MS: 2000,
  INGESTION_RETRY_LIMIT: 2,
  INGESTION_BACKOFF_BASE_MS: 10,
  INGESTION_BACKOFF_MAX_MS: 100,
  HN_BASE_URL: "https://hn.test"
};

function makeFetch(items: Record<number, unknown>) {
  return async (input: Parameters<typeof fetch>[0]) => {
    const url = input.toString();
    const match = url.match(/\/item\/(\d+)\.json/);
    const id = match ? Number(match[1]) : -1;
    return { ok: true, json: async () => items[id] ?? null, status: 200 } as unknown as Response;
  };
}

function createSink() {
  const persisted: RawApiResponseRecord[] = [];
  return { persisted, persist: async (r: RawApiResponseRecord) => { persisted.push(r); } };
}

let originalFetch: typeof globalThis.fetch;
before(() => { originalFetch = globalThis.fetch; });
after(() => { globalThis.fetch = originalFetch; });

test("fetches a single item with no kids", async () => {
  globalThis.fetch = makeFetch({ 1: { id: 1, type: "story" } });
  const result = await new HnTreeFetcher(testConfig, createSink()).fetchStoryTree(1);
  assert.strictEqual(result.totalFetched, 1);
  assert.deepStrictEqual(result.visitedItemIds, [1]);
});

test("fetches story and both its children", async () => {
  globalThis.fetch = makeFetch({
    1: { id: 1, type: "story", kids: [2, 3] },
    2: { id: 2, type: "comment", parent: 1 },
    3: { id: 3, type: "comment", parent: 1 }
  });
  const result = await new HnTreeFetcher(testConfig, createSink()).fetchStoryTree(1);
  assert.strictEqual(result.totalFetched, 3);
  assert.ok(result.visitedItemIds.includes(2));
  assert.ok(result.visitedItemIds.includes(3));
});

test("deduplicates a kid id that appears in multiple parents", async () => {
  // Comment 2 appears in both story's kids and comment 3's kids
  globalThis.fetch = makeFetch({
    1: { id: 1, type: "story", kids: [2, 3] },
    2: { id: 2, type: "comment", parent: 1 },
    3: { id: 3, type: "comment", parent: 1, kids: [2] }
  });
  const result = await new HnTreeFetcher(testConfig, createSink()).fetchStoryTree(1);
  const count2 = result.visitedItemIds.filter(id => id === 2).length;
  assert.strictEqual(count2, 1);
});

test("null API response for a kid is skipped gracefully", async () => {
  globalThis.fetch = makeFetch({ 1: { id: 1, type: "story", kids: [99] }, 99: null });
  const result = await new HnTreeFetcher(testConfig, createSink()).fetchStoryTree(1);
  assert.ok(!result.visitedItemIds.includes(99));
});

test("every successfully fetched item is persisted to the sink", async () => {
  globalThis.fetch = makeFetch({ 1: { id: 1, type: "story" } });
  const sink = createSink();
  await new HnTreeFetcher(testConfig, sink).fetchStoryTree(1);
  assert.strictEqual(sink.persisted.length, 1);
  assert.strictEqual(sink.persisted[0].itemId, 1);
  assert.strictEqual(sink.persisted[0].storyId, 1);
  assert.ok(typeof sink.persisted[0].checksum === "string" && sink.persisted[0].checksum.length === 64);
});
