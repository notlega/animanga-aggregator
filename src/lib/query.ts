import { QueryClient } from "@tanstack/react-query";

/** shared query client, one instance for the provider and the router loaders */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: false,
    },
  },
});
