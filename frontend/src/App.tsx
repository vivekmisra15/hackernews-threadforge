import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";

import { queryClient } from "./api/queryClient";
import { RootLayout } from "./layouts/RootLayout";
import { TrendingPage } from "./pages/TrendingPage";
import { StoryPage } from "./pages/StoryPage";
import { NotFoundPage } from "./pages/NotFoundPage";

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<RootLayout />}>
            <Route index element={<TrendingPage />} />
            <Route path="story/:id" element={<StoryPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
