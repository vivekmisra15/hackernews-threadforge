interface DepthChartProps {
  distribution: Array<{ depth: number; count: number }>;
}

export function DepthChart({ distribution }: DepthChartProps) {
  if (distribution.length === 0) return null;

  const maxCount = Math.max(...distribution.map((d) => d.count));

  return (
    <div className="mt-4">
      <h3 className="mb-3 text-sm font-semibold text-gray-600 dark:text-gray-400">
        Depth Distribution
      </h3>
      <div className="space-y-1.5">
        {distribution.map((entry) => (
          <div key={entry.depth} className="flex items-center gap-2">
            <span className="w-12 text-right text-xs text-gray-500 dark:text-gray-400">
              d={entry.depth}
            </span>
            <div className="flex-1">
              <div
                className="h-5 rounded-md bg-gradient-to-r from-blue-400 to-blue-600 transition-all duration-500 dark:from-blue-500 dark:to-blue-700"
                style={{
                  width: `${(entry.count / maxCount) * 100}%`,
                  minWidth: entry.count > 0 ? "4px" : "0",
                }}
              />
            </div>
            <span className="w-10 text-xs text-gray-500 dark:text-gray-400">
              {entry.count}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
