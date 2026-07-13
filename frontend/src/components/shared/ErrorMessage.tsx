interface ErrorMessageProps {
  error: Error;
}

export function ErrorMessage({ error }: ErrorMessageProps) {
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center dark:border-red-900 dark:bg-red-950">
      <p className="text-sm font-medium text-red-800 dark:text-red-200">
        Something went wrong
      </p>
      <p className="mt-1 text-xs text-red-600 dark:text-red-400">
        {error.message}
      </p>
    </div>
  );
}
