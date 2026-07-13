import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { assembleTree, FlatComment } from "../treeAssembler";

describe("assembleTree", () => {
  it("returns empty roots for empty input", () => {
    const { roots, totalComments, maxTreeDepth } = assembleTree([]);
    assert.deepStrictEqual(roots, []);
    assert.equal(totalComments, 0);
    assert.equal(maxTreeDepth, 0);
  });

  it("handles a single root comment", () => {
    const rows: FlatComment[] = [
      { id: 1, parent_comment_id: null, text: "hello", time_unix: 100, author: "alice", depth: 0 }
    ];
    const { roots, totalComments, maxTreeDepth } = assembleTree(rows);
    assert.equal(roots.length, 1);
    assert.equal(roots[0].id, 1);
    assert.equal(roots[0].author, "alice");
    assert.equal(roots[0].children.length, 0);
    assert.equal(totalComments, 1);
    assert.equal(maxTreeDepth, 0);
  });

  it("builds a linear chain", () => {
    const rows: FlatComment[] = [
      { id: 1, parent_comment_id: null, text: "a", time_unix: 100, author: "a", depth: 0 },
      { id: 2, parent_comment_id: 1, text: "b", time_unix: 101, author: "b", depth: 1 },
      { id: 3, parent_comment_id: 2, text: "c", time_unix: 102, author: "c", depth: 2 },
      { id: 4, parent_comment_id: 3, text: "d", time_unix: 103, author: "d", depth: 3 },
      { id: 5, parent_comment_id: 4, text: "e", time_unix: 104, author: "e", depth: 4 }
    ];
    const { roots, totalComments, maxTreeDepth } = assembleTree(rows);
    assert.equal(roots.length, 1);
    assert.equal(totalComments, 5);
    assert.equal(maxTreeDepth, 4);

    // Walk the chain
    let node = roots[0];
    for (let i = 0; i < 4; i++) {
      assert.equal(node.children.length, 1);
      node = node.children[0];
    }
    assert.equal(node.children.length, 0);
    assert.equal(node.id, 5);
  });

  it("builds a wide tree (many top-level comments)", () => {
    const rows: FlatComment[] = Array.from({ length: 10 }, (_, i) => ({
      id: i + 1,
      parent_comment_id: null,
      text: `comment ${i}`,
      time_unix: 100 + i,
      author: `user${i}`,
      depth: 0
    }));
    const { roots } = assembleTree(rows);
    assert.equal(roots.length, 10);
    roots.forEach((r) => assert.equal(r.children.length, 0));
  });

  it("handles orphans by promoting them to roots", () => {
    const rows: FlatComment[] = [
      { id: 1, parent_comment_id: null, text: "root", time_unix: 100, author: "a", depth: 0 },
      { id: 2, parent_comment_id: 999, text: "orphan", time_unix: 101, author: "b", depth: 1 }
    ];
    const { roots } = assembleTree(rows);
    assert.equal(roots.length, 2);
    assert.equal(roots[1].id, 2);
  });

  it("respects maxDepth parameter", () => {
    const rows: FlatComment[] = [
      { id: 1, parent_comment_id: null, text: "a", time_unix: 100, author: "a", depth: 0 },
      { id: 2, parent_comment_id: 1, text: "b", time_unix: 101, author: "b", depth: 1 },
      { id: 3, parent_comment_id: 2, text: "c", time_unix: 102, author: "c", depth: 2 },
      { id: 4, parent_comment_id: 3, text: "d", time_unix: 103, author: "d", depth: 3 }
    ];
    const { roots, totalComments } = assembleTree(rows, 1);
    assert.equal(totalComments, 4); // totalComments reflects all rows
    assert.equal(roots.length, 1);
    assert.equal(roots[0].children.length, 1);
    // depth 2+ should be pruned
    assert.equal(roots[0].children[0].children.length, 0);
  });

  it("handles a realistic branching tree", () => {
    const rows: FlatComment[] = [
      { id: 1, parent_comment_id: null, text: "root1", time_unix: 100, author: "a", depth: 0 },
      { id: 2, parent_comment_id: null, text: "root2", time_unix: 101, author: "b", depth: 0 },
      { id: 3, parent_comment_id: 1, text: "reply to root1", time_unix: 102, author: "c", depth: 1 },
      { id: 4, parent_comment_id: 1, text: "another reply to root1", time_unix: 103, author: "d", depth: 1 },
      { id: 5, parent_comment_id: 3, text: "nested reply", time_unix: 104, author: "e", depth: 2 }
    ];
    const { roots, maxTreeDepth } = assembleTree(rows);
    assert.equal(roots.length, 2);
    assert.equal(roots[0].children.length, 2); // root1 has 2 children
    assert.equal(roots[1].children.length, 0); // root2 has none
    assert.equal(roots[0].children[0].children.length, 1); // first child has nested reply
    assert.equal(maxTreeDepth, 2);
  });

  it("handles large trees efficiently", () => {
    const rows: FlatComment[] = [];
    // Create 1000 comments: 100 roots, each with 9 children
    for (let root = 0; root < 100; root++) {
      const rootId = root * 10 + 1;
      rows.push({
        id: rootId,
        parent_comment_id: null,
        text: `root ${root}`,
        time_unix: 100 + root,
        author: `user${root}`,
        depth: 0
      });
      for (let child = 1; child <= 9; child++) {
        rows.push({
          id: rootId + child,
          parent_comment_id: rootId,
          text: `child ${child} of root ${root}`,
          time_unix: 100 + root + child,
          author: `user${root}_${child}`,
          depth: 1
        });
      }
    }
    const { roots, totalComments } = assembleTree(rows);
    assert.equal(totalComments, 1000);
    assert.equal(roots.length, 100);
    roots.forEach((r) => assert.equal(r.children.length, 9));
  });

  it("handles null text and author gracefully", () => {
    const rows: FlatComment[] = [
      { id: 1, parent_comment_id: null, text: null, time_unix: null, author: null, depth: 0 }
    ];
    const { roots } = assembleTree(rows);
    assert.equal(roots.length, 1);
    assert.equal(roots[0].text, null);
    assert.equal(roots[0].author, null);
    assert.equal(roots[0].timeUnix, null);
  });
});
