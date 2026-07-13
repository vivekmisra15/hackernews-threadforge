import type { StoryMetricsResponse } from "../../api/types";
import { DepthChart } from "./DepthChart";

interface MetricsPanelProps {
  data: StoryMetricsResponse | undefined;
  isLoading: boolean;
}

function StatCard({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="text-center">
      <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
        {value}
      </div>
      <div className="mt-1 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {label}
      </div>
    </div>
  );
}

function StatSkeleton() {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="h-8 w-12 animate-pulse rounded bg-gray-200 dark:bg-gray-700" />
      <div className="h-3 w-16 animate-pulse rounded bg-gray-200 dark:bg-gray-700" />
    </div>
  );
}

export function MetricsPanel({ data, isLoading }: MetricsPanelProps) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-gray-900">
      <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        Metrics
      </h2>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {isLoading || !data ? (
          <>
            <StatSkeleton />
            <StatSkeleton />
            <StatSkeleton />
            <StatSkeleton />
          </>
        ) : (
          <>
            <StatCard label="Comments" value={data.commentCount} />
            <StatCard label="Participants" value={data.participantCount} />
            <StatCard label="Max Depth" value={data.maxDepth} />
            <StatCard label="Top-Level" value={data.topLevelCount} />
          </>
        )}
      </div>

      {data && data.depthDistribution.length > 0 && (
        <DepthChart distribution={data.depthDistribution} />
      )}
    </div>
  );
}
