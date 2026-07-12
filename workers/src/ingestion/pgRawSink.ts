import { Pool } from "pg";

import { RawResponseSink } from "./rawSink";
import { RawApiResponseRecord } from "./types";

/**
 * Production sink: writes every raw API response into the bronze raw_responses
 * table with an idempotency guard on (item_id, checksum).
 *
 * ON CONFLICT DO NOTHING ensures that re-fetching the same item with identical
 * content does not produce duplicate rows, making ingestion fully idempotent.
 * If the content has changed (edit/delete), the new checksum will produce a
 * new row, preserving the full mutation history in the bronze layer.
 */
export class PgRawResponseSink implements RawResponseSink {
  constructor(private readonly pool: Pool) {}

  async persist(record: RawApiResponseRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO raw_responses
         (item_id, story_id, endpoint, fetched_at, attempt, payload, checksum)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (item_id, checksum) DO NOTHING`,
      [
        record.itemId,
        record.storyId,
        record.endpoint,
        record.fetchedAt,
        record.attempt,
        JSON.stringify(record.payload),
        record.checksum
      ]
    );
  }
}
