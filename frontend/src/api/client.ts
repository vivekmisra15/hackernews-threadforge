import type {
  StoryTreeResponse,
  StoryMetricsResponse,
  TrendingResponse,
} from "./types";

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

class ApiClientError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function apiFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiClientError(
      res.status,
      body?.message ?? res.statusText
    );
  }
  return res.json();
}

export function fetchStoryTree(
  id: number,
  maxDepth?: number
): Promise<StoryTreeResponse> {
  const params = maxDepth !== undefined ? `?maxDepth=${maxDepth}` : "";
  return apiFetch(`/v1/story/${id}/tree${params}`);
}

export function fetchStoryMetrics(
  id: number
): Promise<StoryMetricsResponse> {
  return apiFetch(`/v1/story/${id}/metrics`);
}

export function fetchTrending(
  limit = 20,
  offset = 0
): Promise<TrendingResponse> {
  return apiFetch(`/v1/analytics/trending?limit=${limit}&offset=${offset}`);
}

export { ApiClientError };
