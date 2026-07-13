import { useParams, Link } from "react-router-dom";

import { useStoryTree, useStoryMetrics } from "../api/hooks";
import { StoryHeader } from "../components/story/StoryHeader";
import { MetricsPanel } from "../components/story/MetricsPanel";
import { CommentThread } from "../components/story/CommentThread";
import { LoadingSpinner } from "../components/shared/LoadingSpinner";
import { ErrorMessage } from "../components/shared/ErrorMessage";

export function StoryPage() {
  const { id } = useParams<{ id: string }>();
  const storyId = Number(id);

  const treeQuery = useStoryTree(storyId);
  const metricsQuery = useStoryMetrics(storyId);

  if (isNaN(storyId) || storyId <= 0) {
    return (
      <div className="py-12 text-center">
        <p className="text-gray-500 dark:text-gray-400">Invalid story ID</p>
        <Link to="/" className="mt-4 inline-block text-sm text-hn-orange hover:opacity-70">
          Back to Trending
        </Link>
      </div>
    );
  }

  if (treeQuery.isLoading) return <LoadingSpinner />;
  if (treeQuery.isError) return <ErrorMessage error={treeQuery.error} />;

  const { story, tree, meta } = treeQuery.data!;

  return (
    <div className="space-y-6">
      <Link
        to="/"
        className="inline-flex items-center gap-1 text-sm text-gray-500 transition-colors hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
        Back to Trending
      </Link>

      <StoryHeader story={story} meta={meta} />

      <MetricsPanel data={metricsQuery.data} isLoading={metricsQuery.isLoading} />

      <section>
        <h2 className="mb-4 text-lg font-semibold text-gray-900 dark:text-gray-100">
          {meta.totalComments} {meta.totalComments === 1 ? "Comment" : "Comments"}
        </h2>
        <CommentThread nodes={tree} />
      </section>
    </div>
  );
}
