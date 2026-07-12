import { PoolClient } from "pg";

/**
 * buildClosureRows
 *
 * Implements the closure table insert pattern for a newly inserted comment.
 *
 * A closure table stores every (ancestor, descendant, depth) triplet for every
 * node in the tree. This allows O(1) subtree and ancestor queries without
 * recursive CTEs at query time.
 *
 * Algorithm (standard closure table insertion):
 *   1. Insert self-reference: (commentId, commentId, 0).
 *   2. For each existing ancestor row of the parent comment, insert a new row
 *      where:
 *        ancestor_id   = existing ancestor
 *        descendant_id = this new comment
 *        depth         = existing row's depth + 1
 *
 * This must be called within the same transaction that inserted the comment
 * row, and after the parent comment's closure rows already exist.
 * Processing comments in BFS order (parent before child) satisfies this.
 *
 * ON CONFLICT DO NOTHING makes the operation idempotent for re-runs.
 */
export async function buildClosureRows(
  client: PoolClient,
  commentId: number,
  parentCommentId: number | null
): Promise<void> {
  // Self-reference: every node is its own ancestor at depth 0
  await client.query(
    `INSERT INTO comment_closure (ancestor_id, descendant_id, depth)
     VALUES ($1, $1, 0)
     ON CONFLICT DO NOTHING`,
    [commentId]
  );

  if (parentCommentId === null) {
    // Top-level comment: no ancestry chain to inherit
    return;
  }

  // Inherit all ancestor rows from the parent, each incremented by 1
  await client.query(
    `INSERT INTO comment_closure (ancestor_id, descendant_id, depth)
     SELECT ancestor_id, $1, depth + 1
     FROM   comment_closure
     WHERE  descendant_id = $2
     ON CONFLICT DO NOTHING`,
    [commentId, parentCommentId]
  );
}
