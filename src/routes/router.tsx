import { RouteSkeleton } from "@components/loading";
import { SiteNav } from "@components/site-nav";
import { queryUtils } from "@lib/orpc";
import { queryClient } from "@lib/query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";

/** page titles by route shape, checked in order */
const TITLE_PATTERNS: [RegExp, string][] = [
  [/^\/media\/.+$/, "media"],
  [/^\/library\/conflicts$/, "conflicts"],
  [/^\/library$/, "library"],
  [/^\/browse$/, "browse"],
  [/^\/$/, "search"],
];

/**
 * resolves the document title for a pathname
 *
 * @param pathname - the current location pathname
 * @returns the title suffix, "animanga" when nothing matches
 */
function routeTitle(pathname: string): string {
  for (const [pattern, title] of TITLE_PATTERNS) {
    if (pattern.test(pathname)) {
      return title;
    }
  }

  return "animanga";
}

function RootComponent() {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  useEffect(() => {
    document.title = `animanga · ${routeTitle(pathname)}`;
  }, [pathname]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <header className="mb-6">
        <SiteNav />
      </header>

      <Outlet />
    </div>
  );
}

const rootRoute = createRootRoute({
  component: RootComponent,
  notFoundComponent: () => <Navigate to="/" />,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () =>
    queryClient.ensureQueryData(
      queryUtils.browse.queryOptions({ input: { page: 1 } }),
    ),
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
});

const libraryIndexRoute = createRoute({
  getParentRoute: () => libraryRoute,
  path: "/",
  component: lazyRouteComponent(() => import("@routes/library-page")),
});

const libraryConflictsRoute = createRoute({
  getParentRoute: () => libraryRoute,
  path: "conflicts",
  component: lazyRouteComponent(() => import("@routes/conflicts-page")),
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  browseRoute,
  mediaRoute,
  libraryRoute.addChildren([libraryIndexRoute, libraryConflictsRoute]),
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
