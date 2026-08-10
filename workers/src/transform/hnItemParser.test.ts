import { test } from "node:test";
import assert from "node:assert/strict";

import { parseHnItem } from "./hnItemParser";

const STORY_ID = 1000;

test("parses a story item correctly", () => {
  const raw = { id: 1, type: "story", by: "pg", title: "Hello", url: "https://x.com", score: 100, descendants: 10, time: 1700000000 };
  const result = parseHnItem(raw, STORY_ID);
  assert.ok(result?.type === "story");
  assert.strictEqual(result.id, 1);
  assert.strictEqual(result.by, "pg");
  assert.strictEqual(result.title, "Hello");
  assert.strictEqual(result.score, 100);
  assert.strictEqual(result.isDeleted, false);
  assert.strictEqual(result.isDead, false);
});

test("parses a comment item correctly", () => {
  const raw = { id: 2, type: "comment", by: "user1", text: "Hello!", parent: STORY_ID, time: 1700000001 };
  const result = parseHnItem(raw, STORY_ID);
  assert.ok(result?.type === "comment");
  assert.strictEqual(result.id, 2);
  assert.strictEqual(result.by, "user1");
  assert.strictEqual(result.storyId, STORY_ID);
  assert.strictEqual(result.parentId, STORY_ID);
  assert.strictEqual(result.text, "Hello!");
});

test("maps job type to story", () => {
  const raw = { id: 3, type: "job", by: "corp", title: "We're hiring", time: 1700000002 };
  assert.ok(parseHnItem(raw, STORY_ID)?.type === "story");
});

test("maps poll type to story", () => {
  const raw = { id: 4, type: "poll", by: "user", title: "Vote?", time: 1700000003 };
  assert.ok(parseHnItem(raw, STORY_ID)?.type === "story");
});

test("returns null for pollopt", () => {
  const raw = { id: 5, type: "pollopt", by: "user", time: 1700000004 };
  assert.strictEqual(parseHnItem(raw, STORY_ID), null);
});

test("sets isDeleted when deleted flag is true", () => {
  const raw = { id: 6, type: "comment", deleted: true, by: "user", time: 1700000005 };
  assert.strictEqual(parseHnItem(raw, STORY_ID)?.isDeleted, true);
});

test("sets isDead when dead flag is true", () => {
  const raw = { id: 7, type: "story", dead: true, by: "user", title: "Dead", time: 1700000006 };
  assert.strictEqual(parseHnItem(raw, STORY_ID)?.isDead, true);
});

test("returns null when id field is missing", () => {
  assert.strictEqual(parseHnItem({ type: "story" }, STORY_ID), null);
});

test("returns null for null input", () => {
  assert.strictEqual(parseHnItem(null, STORY_ID), null);
});
