/**
 * hnItemParser.ts
 *
 * Converts raw HN Firebase API payloads (stored as JSONB in raw_responses) into
 * strongly typed domain objects consumed by the Silver transform worker.
 *
 * HN item types handled:
 *   "story" | "job" | "poll"  → ParsedStory  (normalised into the stories table)
 *   "comment"                 → ParsedComment (normalised into the comments table)
 *   "pollopt"                 → null (skipped; not relevant for thread analytics)
 */

export interface ParsedStory {
  type: "story";
  id: number;
  by: string | null;
  title: string | null;
  url: string | null;
  score: number | null;
  descendants: number | null;
  timeUnix: number | null;
  isDeleted: boolean;
  isDead: boolean;
}

export interface ParsedComment {
  type: "comment";
  id: number;
  storyId: number;
  by: string | null;
  text: string | null;
  /** Raw parent field from HN — may be the story ID (for top-level comments)
   *  or a parent comment ID (for nested). Silver worker resolves this. */
  parentId: number | null;
  timeUnix: number | null;
  isDeleted: boolean;
  isDead: boolean;
}

export type ParsedItem = ParsedStory | ParsedComment;

// Loose shape of the HN Firebase API item object
interface HnRaw {
  id?: number;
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
}

export function parseHnItem(raw: unknown, storyId: number): ParsedItem | null {
  if (!raw || typeof raw !== "object") return null;

  const item = raw as HnRaw;
  if (typeof item.id !== "number") return null;

  const isDeleted = item.deleted === true;
  const isDead = item.dead === true;

  if (item.type === "story" || item.type === "job" || item.type === "poll") {
    return {
      type: "story",
      id: item.id,
      by: item.by ?? null,
      title: item.title ?? null,
      url: item.url ?? null,
      score: item.score ?? null,
      descendants: item.descendants ?? null,
      timeUnix: item.time ?? null,
      isDeleted,
      isDead
    };
  }

  if (item.type === "comment") {
    return {
      type: "comment",
      id: item.id,
      storyId,
      by: item.by ?? null,
      text: item.text ?? null,
      parentId: item.parent ?? null,
      timeUnix: item.time ?? null,
      isDeleted,
      isDead
    };
  }

  return null;
}
