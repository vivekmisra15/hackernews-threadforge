import { useState } from "react";

import { useTrending } from "../api/hooks";
import { TrendingList } from "../components/trending/TrendingList";
import { Pagination } from "../components/shared/Pagination";
import { ErrorMessage } from "../components/shared/ErrorMessage";
import { EmptyState } from "../components/shared/EmptyState";
import { SkeletonCard } from "../components/shared/SkeletonCard";

const LIMIT = 20;

export function TrendingPage() {
  const [offset, setOffset] = useState(0);
  const { data, isLoading, isError, error } = useTrending(LIMIT, offset);

  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold text-gray-900 dark:text-gray-100">
        Trending Stories
      </h1>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }, (_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : isError ? (
        <ErrorMessage error={error} />
      ) : !data?.trending.length ? (
        <EmptyState message="No trending stories right now. Run the workers to ingest some data." />
      ) : (
        <>
          <TrendingList stories={data.trending} />
          <Pagination
            offset={offset}
            limit={LIMIT}
            hasMore={data.pagination.hasMore}
            onPrev={() => setOffset((o) => Math.max(0, o - LIMIT))}
            onNext={() => setOffset((o) => o + LIMIT)}
          />
        </>
      )}
    </div>
  );
}
