import crypto from "node:crypto";

import { RawApiResponseRecord } from "./types";
import { logger } from "../lib/logger";

export interface RawResponseSink {
  persist(record: RawApiResponseRecord): Promise<void>;
}

/** Development fallback sink: logs a compact summary without the full payload. */
export class ConsoleRawResponseSink implements RawResponseSink {
  async persist(record: RawApiResponseRecord): Promise<void> {
    logger.info({ itemId: record.itemId, storyId: record.storyId, checksum: record.checksum }, "raw response persisted (console sink)");
  }
}

export function computePayloadChecksum(payload: unknown): string {
  const serialized = JSON.stringify(payload);
  return crypto.createHash("sha256").update(serialized).digest("hex");
}
