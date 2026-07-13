import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <h1 className="text-6xl font-bold text-gray-300 dark:text-gray-700">404</h1>
      <p className="mt-4 text-lg text-gray-500 dark:text-gray-400">
        Page not found
      </p>
      <Link
        to="/"
        className="mt-6 rounded-lg bg-hn-orange px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-80"
      >
        Back to Trending
      </Link>
    </div>
  );
}
