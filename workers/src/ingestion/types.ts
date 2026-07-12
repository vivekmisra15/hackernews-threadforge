export interface IngestionJob {
  runId: string;
  storyId: number;
  reason: "topstories" | "backfill" | "manual";
}

export interface TransformJob {
  runId: string;
  storyId: number;
  /** All item IDs fetched during Bronze ingestion for this story. */
  itemIds: number[];
}

export interface HnItem {
  id: number;
  type?: string;
  by?: string;
  time?: number;
  text?: string;
  kids?: number[];
  parent?: number;
  score?: number;
  title?: string;
  url?: string;
  dead?: boolean;
  deleted?: boolean;
  descendants?: number;
  [key: string]: unknown;
}

export interface RawApiResponseRecord {
  itemId: number;
  /** Root story that initiated the fetch tree for this item. */
  storyId: number;
  endpoint: string;
  fetchedAt: string;
  attempt: number;
  payload: unknown;
  checksum: string;
}
