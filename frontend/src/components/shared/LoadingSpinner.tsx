export function LoadingSpinner() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-gray-200 border-t-hn-orange dark:border-gray-700 dark:border-t-hn-orange" />
    </div>
  );
}
