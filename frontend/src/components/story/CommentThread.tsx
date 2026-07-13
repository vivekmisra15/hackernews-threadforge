import type { CommentNode } from "../../api/types";
import { CommentNodeComponent } from "./CommentNode";

interface CommentThreadProps {
  nodes: CommentNode[];
}

export function CommentThread({ nodes }: CommentThreadProps) {
  if (nodes.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-gray-400 dark:text-gray-500">
        No comments yet.
      </p>
    );
  }

  return (
    <div>
      {nodes.map((node) => (
        <CommentNodeComponent key={node.id} node={node} />
      ))}
    </div>
  );
}
