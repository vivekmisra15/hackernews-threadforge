import { test } from "node:test";
import assert from "node:assert/strict";

import { sortCommentsBfs } from "./silverWorker";
import type { ParsedComment } from "./hnItemParser";

const STORY_ID = 100;

function comment(id: number, parentId: number): ParsedComment {
  return { type: "comment", id, storyId: STORY_ID, by: "u", text: "t", parentId, timeUnix: id, isDeleted: false, isDead: false };
}

test("empty array returns empty array", () => {
  assert.deepStrictEqual(sortCommentsBfs([], STORY_ID), []);
});

test("single top-level comment (parent === storyId) is returned", () => {
  const result = sortCommentsBfs([comment(1, STORY_ID)], STORY_ID);
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].id, 1);
});

test("parent always precedes its child regardless of input order", () => {
  // Input is reverse order — child before parent
  const result = sortCommentsBfs([comment(2, 1), comment(1, STORY_ID)], STORY_ID);
  const ids = result.map(c => c.id);
  assert.ok(ids.indexOf(1) < ids.indexOf(2), "parent (1) must precede child (2)");
});

test("grandparent → parent → child ordering is preserved", () => {
  const result = sortCommentsBfs([comment(3, 2), comment(2, 1), comment(1, STORY_ID)], STORY_ID);
  const ids = result.map(c => c.id);
  assert.ok(ids.indexOf(1) < ids.indexOf(2));
  assert.ok(ids.indexOf(2) < ids.indexOf(3));
});

test("two independent threads — all items included", () => {
  const comments = [comment(1, STORY_ID), comment(2, STORY_ID), comment(3, 1), comment(4, 2)];
  const result = sortCommentsBfs(comments, STORY_ID);
  assert.strictEqual(result.length, 4);
  const ids = new Set(result.map(c => c.id));
  [1, 2, 3, 4].forEach(id => assert.ok(ids.has(id)));
});

test("orphan comment (parent not in set) is appended", () => {
  const orphan = { ...comment(99, 50) }; // parent 50 is not in the array
  const result = sortCommentsBfs([comment(1, STORY_ID), orphan], STORY_ID);
  assert.strictEqual(result.length, 2);
  assert.ok(result.some(c => c.id === 99));
});
