import { test } from "node:test";
import assert from "node:assert/strict";

import { assembleTree, FlatComment } from "./treeAssembler";

function generateComments(count: number): FlatComment[] {
  const rows: FlatComment[] = [];
  // Flat chain: each comment is a child of the previous
  for (let i = 1; i <= count; i++) {
    rows.push({ id: i, parent_comment_id: i === 1 ? null : i - 1, text: `c${i}`, time_unix: i, author: `u${i}`, depth: i - 1 });
  }
  return rows;
}

function generateWideTree(rootCount: number, childrenPerRoot: number): FlatComment[] {
  const rows: FlatComment[] = [];
  for (let r = 1; r <= rootCount; r++) {
    rows.push({ id: r, parent_comment_id: null, text: `r${r}`, time_unix: r, author: `u`, depth: 0 });
    for (let c = 0; c < childrenPerRoot; c++) {
      const childId = rootCount + (r - 1) * childrenPerRoot + c + 1;
      rows.push({ id: childId, parent_comment_id: r, text: `c${childId}`, time_unix: childId, author: `u`, depth: 1 });
    }
  }
  return rows;
}

test("perf: 1 000 comments assemble in under 100ms", () => {
  const rows = generateComments(1_000);
  const start = performance.now();
  assembleTree(rows);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 100, `Took ${elapsed.toFixed(1)}ms, expected < 100ms`);
});

test("perf: 5 000 comments assemble in under 300ms", () => {
  const rows = generateComments(5_000);
  const start = performance.now();
  assembleTree(rows);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 300, `Took ${elapsed.toFixed(1)}ms, expected < 300ms`);
});

test("perf: wide tree (200 roots × 20 children) assembles in under 50ms", () => {
  const rows = generateWideTree(200, 20); // 4 200 total
  const start = performance.now();
  const { roots } = assembleTree(rows);
  const elapsed = performance.now() - start;
  assert.strictEqual(roots.length, 200);
  assert.ok(elapsed < 50, `Took ${elapsed.toFixed(1)}ms, expected < 50ms`);
});

test("perf: scaling is sub-quadratic between 1K and 5K", () => {
  const rows1k = generateComments(1_000);
  const rows5k = generateComments(5_000);

  const t1 = performance.now();
  assembleTree(rows1k);
  const elapsed1k = performance.now() - t1;

  const t2 = performance.now();
  assembleTree(rows5k);
  const elapsed5k = performance.now() - t2;

  // 5× the data should take less than 25× the time (generous O(n log n) bound)
  assert.ok(elapsed5k < elapsed1k * 25,
    `5K (${elapsed5k.toFixed(1)}ms) took more than 25× 1K (${elapsed1k.toFixed(1)}ms)`);
});
