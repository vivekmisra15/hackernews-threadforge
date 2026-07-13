import type { StorySnapshot } from "../../api/types";
import { timeAgo, formatHostname } from "../../utils/time";

interface StoryHeaderProps {
  story: StorySnapshot;
  meta: { totalComments: number; maxDepth: number };
}

export function StoryHeader({ story, meta }: StoryHeaderProps) {
  const hostname = formatHostname(story.url);

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-gray-900">
      <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">
        {story.url ? (
          <a
            href={story.url}
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-hn-orange"
          >
            {story.title ?? "Untitled"}
            <svg className="ml-1 inline h-4 w-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
          </a>
        ) : (
          story.title ?? "Untitled"
        )}
      </h1>

      {hostname && (
        <p className="mt-1 text-sm text-gray-400 dark:text-gray-500">
          {hostname}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-hn-orange/10 px-3 py-1 text-sm font-medium text-hn-orange">
          {story.score ?? 0} pts
        </span>
        <span className="rounded-full bg-gray-100 px-3 py-1 text-sm font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300">
          {meta.totalComments} comments
        </span>
        <span className="rounded-full bg-gray-100 px-3 py-1 text-sm font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300">
          depth {meta.maxDepth}
        </span>
      </div>

      <div className="mt-3 flex items-center gap-3 text-sm text-gray-500 dark:text-gray-400">
        {story.author && <span>by {story.author}</span>}
        <span>{timeAgo(story.timeUnix)}</span>
        <a
          href={`https://news.ycombinator.com/item?id=${story.id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-hn-orange transition-opacity hover:opacity-70"
        >
          View on HN
        </a>
      </div>
    </div>
  );
}
