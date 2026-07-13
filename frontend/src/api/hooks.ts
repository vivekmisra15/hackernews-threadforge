import { useQuery } from "@tanstack/react-query";

import { fetchStoryTree, fetchStoryMetrics, fetchTrending } from "./client";

export function useStoryTree(id: number, maxDepth?: number) {
  return useQuery({
    queryKey: ["storyTree", id, maxDepth] as const,
    queryFn: () => fetchStoryTree(id, maxDepth),
  });
}

export function useStoryMetrics(id: number) {
  return useQuery({
    queryKey: ["storyMetrics", id] as const,
    queryFn: () => fetchStoryMetrics(id),
  });
}

export function useTrending(limit = 20, offset = 0) {
  return useQuery({
    queryKey: ["trending", limit, offset] as const,
    queryFn: () => fetchTrending(limit, offset),
  });
}
