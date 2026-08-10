import { test } from "node:test";
import assert from "node:assert/strict";

import { assembleTree, FlatComment } from "./treeAssembler";

function row(id: number, parentId: number | null, depth: number): FlatComment {
  return { id, parent_comment_id: parentId, text: `c${id}`, time_unix: id, author: `u${id}`, depth };
}

test("empty input returns empty roots", () => {
  const { roots, totalComments, maxTreeDepth } = assembleTree([]);
  assert.strictEqual(roots.length, 0);
  assert.strictEqual(totalComments, 0);
  assert.strictEqual(maxTreeDepth, 0);
});

test("single root with no children", () => {
  const { roots } = assembleTree([row(1, null, 0)]);
  assert.strictEqual(roots.length, 1);
  assert.strictEqual(roots[0].children.length, 0);
});

test("two independent roots", () => {
  const { roots } = assembleTree([row(1, null, 0), row(2, null, 0)]);
  assert.strictEqual(roots.length, 2);
});

test("child is attached to parent", () => {
  const { roots } = assembleTree([row(1, null, 0), row(2, 1, 1)]);
  assert.strictEqual(roots.length, 1);
  assert.strictEqual(roots[0].children.length, 1);
  assert.strictEqual(roots[0].children[0].id, 2);
});

test("three levels of nesting", () => {
  const { roots } = assembleTree([row(1, null, 0), row(2, 1, 1), row(3, 2, 2)]);
  assert.strictEqual(roots[0].children[0].children[0].id, 3);
});

test("maxDepth=0 prunes all children from roots", () => {
  const { roots } = assembleTree([row(1, null, 0), row(2, 1, 1)], 0);
  assert.strictEqual(roots.length, 1);
  assert.strictEqual(roots[0].children.length, 0);
});

test("maxDepth=1 prunes grandchildren only", () => {
  const { roots } = assembleTree([row(1, null, 0), row(2, 1, 1), row(3, 2, 2)], 1);
  assert.strictEqual(roots[0].children.length, 1);
  assert.strictEqual(roots[0].children[0].children.length, 0);
});

test("orphan (parent absent from input) becomes a root", () => {
  const { roots } = assembleTree([row(99, 50, 1)]); // parent 50 not present
  assert.strictEqual(roots.length, 1);
  assert.strictEqual(roots[0].id, 99);
});

test("totalComments equals input row count", () => {
  const rows = [row(1, null, 0), row(2, 1, 1), row(3, 2, 2)];
  assert.strictEqual(assembleTree(rows).totalComments, 3);
});

test("maxTreeDepth reflects the deepest comment", () => {
  const rows = [row(1, null, 0), row(2, 1, 1), row(3, 2, 2), row(4, 3, 3)];
  assert.strictEqual(assembleTree(rows).maxTreeDepth, 3);
});
