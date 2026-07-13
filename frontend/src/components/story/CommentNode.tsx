import { useState } from "react";
import type { CommentNode as CommentNodeType } from "../../api/types";
import { timeAgo } from "../../utils/time";

interface CommentNodeProps {
  node: CommentNodeType;
  defaultCollapsed?: boolean;
}

const BORDER_COLORS = [
  "border-blue-300 dark:border-blue-700",
  "border-green-300 dark:border-green-700",
  "border-purple-300 dark:border-purple-700",
  "border-amber-300 dark:border-amber-700",
  "border-rose-300 dark:border-rose-700",
];

export function CommentNodeComponent({ node, defaultCollapsed }: CommentNodeProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed ?? false);
  const borderColor = BORDER_COLORS[node.depth % BORDER_COLORS.length];

  return (
    <div
      className="mt-3"
      style={{ marginLeft: Math.min(node.depth * 24, 120) }}
    >
      <div className={`border-l-2 ${borderColor} pl-4`}>
        {/* Header */}
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium text-hn-orange">
            {node.author ?? "[anonymous]"}
          </span>
          <span className="text-xs text-gray-400 dark:text-gray-500">
            {timeAgo(node.timeUnix)}
          </span>
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="text-xs text-gray-400 transition-colors hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300"
          >
            [{collapsed ? "+" : "-"}]
          </button>
          {collapsed && node.children.length > 0 && (
            <span className="text-xs text-gray-400 dark:text-gray-500">
              {node.children.length} {node.children.length === 1 ? "reply" : "replies"}
            </span>
          )}
        </div>

        {/* Body + Children */}
        {!collapsed && (
          <>
            {node.text ? (
              <div
                className="mt-1 text-sm leading-relaxed text-gray-700 dark:text-gray-300 [&_a]:text-blue-600 [&_a]:underline dark:[&_a]:text-blue-400 [&_p]:mb-2 [&_p:last-child]:mb-0 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-gray-100 [&_pre]:p-3 [&_pre]:text-xs dark:[&_pre]:bg-gray-800 [&_code]:text-xs"
                dangerouslySetInnerHTML={{ __html: node.text }}
              />
            ) : (
              <p className="mt-1 text-sm italic text-gray-400 dark:text-gray-500">
                [deleted]
              </p>
            )}

            {node.children.length > 0 && (
              <div>
                {node.children.map((child) => (
                  <CommentNodeComponent
                    key={child.id}
                    node={child}
                    defaultCollapsed={child.depth > 3}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
