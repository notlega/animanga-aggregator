import {
  DetailSkeleton,
  GridSkeleton,
  TableSkeleton,
} from "@components/loading";
import { SiteNav } from "@components/site-nav";
import { catalogSearchSchema, recsFilters } from "@lib/filters";
import { queryUtils } from "@lib/orpc";
import { queryClient } from "@lib/query";
import { LIBRARY_SORTS } from "@libs/consts";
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
  [/^\/for-you$/, "for you"],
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

      <footer className="mt-12 text-xs text-muted">
        <p>
          catalog data © mangabaka contributors and metadata providers, cc
          by-nc-sa 4.0
        </p>
      </footer>
    </div>
  );
}

const rootRoute = createRootRoute({
  component: RootComponent,
  notFoundComponent: () => <Navigate to="/" search={{ page: 1 }} />,
});

const indexSearchSchema = catalogSearchSchema.extend({
  page: z.coerce.number().int().min(1).catch(1),
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: indexSearchSchema,
  beforeLoad: () => {
    queryClient.ensureQueryData(
      queryUtils.browse.queryOptions({ input: { page: 1 } }),
    );
    queryClient.ensureQueryData(
      queryUtils.facets.queryOptions({ input: undefined }),
    );
  },
  component: lazyRouteComponent(() => import("@routes/search-page")),
});

const browseSearchSchema = catalogSearchSchema.extend({
  page: z.coerce.number().int().min(1).catch(1),
  sort: z.enum(["popularity", "score", "year"]).optional().catch(undefined),
});

const browseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/browse",
  validateSearch: browseSearchSchema,
  beforeLoad: () => {
    queryClient.ensureQueryData(
      queryUtils.facets.queryOptions({ input: undefined }),
    );
  },
  component: lazyRouteComponent(() => import("@routes/browse-page")),
});

const forYouRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/for-you",
  validateSearch: catalogSearchSchema,
  component: lazyRouteComponent(() => import("@routes/for-you-page")),
});

const mediaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/media/$id",
  validateSearch: catalogSearchSchema,
  beforeLoad: ({ params, search, cause }) => {
    if (cause === "stay") {
      return;
    }

    return queryClient.ensureQueryData(
      queryUtils.media.queryOptions({
        input: {
          internalId: Number(params.id),
          nsfw: search.nsfw === "true",
          filters: recsFilters(search),
        },
      }),
    );
  },
  pendingComponent: DetailSkeleton,
  component: lazyRouteComponent(() => import("@routes/media-page")),
});

const librarySearchSchema = z.object({
  page: z.coerce.number().int().min(1).catch(1),
  sort: z.enum(LIBRARY_SORTS).optional().catch(undefined),
});

const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/library",
  beforeLoad: () => {
    queryClient.ensureQueryData(
      queryUtils.library.queue.queryOptions({ input: undefined }),
    );
  },
});

const libraryIndexRoute = createRoute({
  getParentRoute: () => libraryRoute,
  path: "/",
  validateSearch: librarySearchSchema,
  beforeLoad: ({ search }) => {
    queryClient.ensureQueryData(
      queryUtils.library.list.queryOptions({
        input: { page: search.page, sort: search.sort ?? "updated" },
      }),
    );
  },
  pendingComponent: TableSkeleton,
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
  forYouRoute,
  mediaRoute,
  libraryRoute.addChildren([libraryIndexRoute, libraryConflictsRoute]),
]);

export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPendingMs: 100,
  defaultPendingComponent: GridSkeleton,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
