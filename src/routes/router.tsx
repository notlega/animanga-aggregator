import { RouteSkeleton } from "@components/loading";
import { queryUtils } from "@lib/orpc";
import { queryClient } from "@lib/query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  Outlet,
} from "@tanstack/react-router";
import { z } from "zod";

const rootRoute = createRootRoute({
  component: () => (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Outlet />
    </div>
  ),
  notFoundComponent: () => <Navigate to="/" />,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: lazyRouteComponent(() => import("@routes/search-page")),
});

const browseSearchSchema = z.object({
  page: z.coerce.number().int().min(1).catch(1),
});

const browseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/browse",
  validateSearch: browseSearchSchema,
  beforeLoad: ({ search }) =>
    queryClient.ensureQueryData(
      queryUtils.browse.queryOptions({ input: { page: search.page } }),
    ),
  component: lazyRouteComponent(() => import("@routes/browse-page")),
});

const mediaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/media/$id",
  beforeLoad: ({ params }) =>
    queryClient.ensureQueryData(
      queryUtils.media.queryOptions({
        input: { internalId: Number(params.id) },
      }),
    ),
  component: lazyRouteComponent(() => import("@routes/media-page")),
});

const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/library",
  beforeLoad: () => {
    queryClient.ensureQueryData(
      queryUtils.library.list.queryOptions({ input: undefined }),
    );
    queryClient.ensureQueryData(
      queryUtils.library.queue.queryOptions({ input: undefined }),
    );
  },
  component: lazyRouteComponent(() => import("@routes/library-page")),
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  browseRoute,
  mediaRoute,
  libraryRoute,
]);

export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPendingMs: 100,
  defaultPendingComponent: RouteSkeleton,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
