import type { TrendingStory } from "../../api/types";
import { StoryCard } from "./StoryCard";

interface TrendingListProps {
  stories: TrendingStory[];
}

export function TrendingList({ stories }: TrendingListProps) {
  return (
    <div className="space-y-3">
      {stories.map((story) => (
        <StoryCard key={story.id} story={story} />
      ))}
    </div>
  );
}
