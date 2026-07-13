export interface StorySnapshot {
  id: number;
  title: string | null;
  author: string | null;
  url: string | null;
  score: number | null;
  descendants: number | null;
  timeUnix: number | null;
}

export interface CommentNode {
  id: number;
  author: string | null;
  text: string | null;
  timeUnix: number | null;
  depth: number;
  children: CommentNode[];
}

export interface StoryTreeResponse {
  story: StorySnapshot;
  tree: CommentNode[];
  meta: {
    totalComments: number;
    maxDepth: number;
    fetchedAt: string;
  };
}

export interface StoryMetricsResponse {
  storyId: number;
  title: string | null;
  score: number | null;
  descendants: number | null;
  commentCount: number;
  topLevelCount: number;
  maxDepth: number;
  participantCount: number;
  depthDistribution: Array<{ depth: number; count: number }>;
  fetchedAt: string;
}

export interface TrendingStory extends StorySnapshot {
  trendScore: number;
  rank: number;
}

export interface TrendingResponse {
  trending: TrendingStory[];
  pagination: { limit: number; offset: number; hasMore: boolean };
  fetchedAt: string;
}
