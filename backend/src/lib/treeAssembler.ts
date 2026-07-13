export interface FlatComment {
  id: number;
  parent_comment_id: number | null;
  text: string | null;
  time_unix: number | null;
  author: string | null;
  depth: number;
}

export interface CommentNode {
  id: number;
  author: string | null;
  text: string | null;
  timeUnix: number | null;
  depth: number;
  children: CommentNode[];
}

/**
 * Assembles a flat list of comments into a nested tree.
 * O(n) single pass — same pattern as sortCommentsBfs in the Silver worker.
 *
 * If maxDepth is provided, children deeper than maxDepth are pruned.
 */
export function assembleTree(
  rows: FlatComment[],
  maxDepth?: number
): { roots: CommentNode[]; totalComments: number; maxTreeDepth: number } {
  const nodeMap = new Map<number, CommentNode>();
  let maxTreeDepth = 0;

  for (const row of rows) {
    nodeMap.set(row.id, {
      id: row.id,
      author: row.author,
      text: row.text,
      timeUnix: row.time_unix,
      depth: row.depth,
      children: []
    });
    if (row.depth > maxTreeDepth) {
      maxTreeDepth = row.depth;
    }
  }

  const roots: CommentNode[] = [];

  for (const row of rows) {
    if (maxDepth !== undefined && row.depth > maxDepth) continue;

    const node = nodeMap.get(row.id)!;
    if (row.parent_comment_id === null) {
      roots.push(node);
    } else {
      const parent = nodeMap.get(row.parent_comment_id);
      if (parent && (maxDepth === undefined || parent.depth <= maxDepth)) {
        parent.children.push(node);
      } else {
        roots.push(node);
      }
    }
  }

  const totalComments = rows.length;
  return { roots, totalComments, maxTreeDepth };
}
