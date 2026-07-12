import { getExponentialBackoffDelay, sleep } from "./backoff";
import { WorkerConfig } from "../config";
import { computePayloadChecksum, RawResponseSink } from "./rawSink";
import { HnItem } from "./types";

interface FetchResult {
  visitedItemIds: number[];
  totalFetched: number;
}

export class HnTreeFetcher {
  constructor(
    private readonly config: WorkerConfig,
    private readonly sink: RawResponseSink
  ) {}

  async fetchStoryTree(storyId: number): Promise<FetchResult> {
    const queue: number[] = [storyId];
    const discovered = new Set<number>();
    const visited: number[] = [];

    while (queue.length > 0) {
      const batch = queue.splice(0, this.config.INGESTION_CONCURRENCY);
      const outcomes = await Promise.all(batch.map((id) => this.fetchItemWithPolicy(id, storyId)));

      for (const item of outcomes) {
        if (!item || discovered.has(item.id)) {
          continue;
        }

        discovered.add(item.id);
        visited.push(item.id);

        if (Array.isArray(item.kids) && item.kids.length > 0) {
          for (const kidId of item.kids) {
            if (!discovered.has(kidId)) {
              queue.push(kidId);
            }
          }
        }
      }
    }

    return {
      visitedItemIds: visited,
      totalFetched: visited.length
    };
  }

  private async fetchItemWithPolicy(itemId: number, storyId: number): Promise<HnItem | null> {
    const endpoint = `${this.config.HN_BASE_URL}/item/${itemId}.json`;

    for (let attempt = 1; attempt <= this.config.INGESTION_RETRY_LIMIT; attempt += 1) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => {
        controller.abort();
      }, this.config.INGESTION_TIMEOUT_MS);

      try {
        const response = await fetch(endpoint, {
          signal: controller.signal
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status} for ${endpoint}`);
        }

        const payload = (await response.json()) as HnItem | null;
        if (!payload || typeof payload.id !== "number") {
          return null;
        }

        await this.sink.persist({
          itemId: payload.id,
          storyId,
          endpoint,
          fetchedAt: new Date().toISOString(),
          attempt,
          payload,
          checksum: computePayloadChecksum(payload)
        });

        return payload;
      } catch (error) {
        const isLastAttempt = attempt === this.config.INGESTION_RETRY_LIMIT;
        if (isLastAttempt) {
          console.error("[ingestion] failed after retries", {
            itemId,
            endpoint,
            error: error instanceof Error ? error.message : String(error)
          });
          return null;
        }

        const waitForMs = getExponentialBackoffDelay(
          attempt,
          this.config.INGESTION_BACKOFF_BASE_MS,
          this.config.INGESTION_BACKOFF_MAX_MS
        );
        await sleep(waitForMs);
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    return null;
  }
}
