import { Link } from "react-router-dom";
import type { TrendingStory } from "../../api/types";
import { timeAgo, formatHostname } from "../../utils/time";

interface StoryCardProps {
  story: TrendingStory;
}

export function StoryCard({ story }: StoryCardProps) {
  const hostname = formatHostname(story.url);

  return (
    <Link
      to={`/story/${story.id}`}
      className="group flex items-center gap-4 rounded-xl border border-gray-200 bg-white p-4 transition-shadow hover:shadow-md dark:border-gray-800 dark:bg-gray-900"
    >
      <span className="hidden w-10 text-center text-2xl font-bold text-gray-300 dark:text-gray-600 sm:block">
        {story.rank}
      </span>

      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-semibold text-gray-900 transition-colors group-hover:text-hn-orange dark:text-gray-100">
          {story.title ?? "Untitled"}
          {hostname && (
            <span className="ml-2 text-xs font-normal text-gray-400 dark:text-gray-500">
              ({hostname})
            </span>
          )}
        </h3>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          <span className="font-medium text-hn-orange">{story.score ?? 0}</span> points
          {story.author && <> by {story.author}</>}
          {" | "}
          {timeAgo(story.timeUnix)}
        </p>
      </div>

      <div className="flex-shrink-0 rounded-lg bg-gray-100 px-3 py-1 text-sm font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300">
        {story.descendants ?? 0} comments
      </div>
    </Link>
  );
}
