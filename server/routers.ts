import { LIBRARY_STATUSES } from "@db/types";
import { applyLibraryEdit, resolveReviewEntry } from "@library/edit";
import { LIBRARY_SORTS, PAGE_SIZE } from "@libs/consts";
import { os } from "@orpc/server";
import { similar } from "@recs/engine";
import { forYou as forYouQuery, libraryFingerprint } from "@recs/foryou";
import { getRecs, type ServerContext, setRecs } from "@server/context";
import {
  BrowseSortSchema,
  browsePage,
  CatalogFiltersSchema,
  CatalogSortSchema,
  libraryList,
  mediaDetail,
  pickTitle,
  reviewQueueList,
  SEARCH_POOL,
  searchCatalog,
} from "@server/queries";
import { sql } from "kysely";
import { z } from "zod";

const base = os.$context<ServerContext>();

const searchQuery = base
  .input(
    z.object({
      query: z.string().min(1).max(200),
      page: z.number().int().min(1).default(1),
      filters: CatalogFiltersSchema,
      sort: CatalogSortSchema.default("relevance"),
    }),
  )
  .handler(async ({ input, context }) => {
    const ids = context.search.search(input.query, SEARCH_POOL);

    if (ids.length === 0) {
      return { rows: [], total: 0 };
    }

    const pool = await searchCatalog(
      context.db,
      ids,
      input.filters ?? null,
      input.sort,
      [...context.enabledTypes],
    );

    const offset = (input.page - 1) * PAGE_SIZE;

    return {
      rows: pool
        .slice(offset, offset + PAGE_SIZE)
        .map((row) => ({ ...row, title: pickTitle(row) })),
      total: pool.length,
    };
  });

const browse = base
  .input(
    z.object({
      page: z.number().int().min(1).default(1),
      filters: CatalogFiltersSchema,
      sort: BrowseSortSchema.default("popularity"),
    }),
  )
  .handler(async ({ input, context }) => {
    return browsePage(
      context.db,
      input.page,
      input.filters ?? null,
      input.sort,
      [...context.enabledTypes],
    );
  });

const facets = base.input(z.object({}).optional()).handler(({ context }) => {
  return context.db
    .selectFrom("media_genres")
    .innerJoin("media", "media.internal_id", "media_genres.internal_id")
    .select(sql<string>`distinct canonical_id`.as("canonical_id"))
    .where("media.type", "in", [...context.enabledTypes])
    .$if(context.adultIds.size > 0, (qb) =>
      qb.where("canonical_id", "not in", [...context.adultIds]),
    )
    .orderBy("canonical_id", "asc")
    .execute();
});

const media = base
  .input(
    z.object({
      internalId: z.number().int().min(1),
      nsfw: z.boolean().default(false),
      filters: z
        .object({
          format: z.string().max(30).optional(),
          status: z.string().max(30).optional(),
          country: z
            .string()
            .length(2)
            .transform((country) => country.toUpperCase())
            .optional(),
          genres: z.array(z.string().min(1).max(60)).max(20).optional(),
          genreMode: z.enum(["any", "all"]).optional(),
          genresNot: z.array(z.string().min(1).max(60)).max(20).optional(),
          yearFrom: z.number().int().min(1917).max(2100).optional(),
          yearTo: z.number().int().min(1917).max(2100).optional(),
          minScore: z.number().int().min(0).max(100).optional(),
        })
        .prefault({}),
    }),
  )
  .handler(async ({ input, context }) => {
    const detail = await mediaDetail(context.db, input.internalId);

    if (detail === null) {
      return null;
    }

    const recsKey = JSON.stringify([
      "recs",
      input.internalId,
      input.nsfw,
      context.weights,
      input.filters,
    ]);
    const cached = getRecs(context.recsCache, recsKey);
    const recs =
      cached ??
      (context.enabledTypes.has(detail.media.type)
        ? await similar(context.db, input.internalId, {
            weights: context.weights,
            limit: 20,
            nsfw: input.nsfw,
            filters: input.filters,
          })
        : []);

    if (cached === undefined) {
      setRecs(context.recsCache, recsKey, recs);
    }

    return { detail, similar: recs, weights: context.weights };
  });

const listLibrary = base
  .input(
    z
      .object({
        query: z.string().min(1).max(100).optional(),
        page: z.number().int().min(1).default(1),
        sort: z.enum(LIBRARY_SORTS).default("updated"),
      })
      .optional(),
  )
  .handler(({ input, context }) => {
    return libraryList(
      context.db,
      input?.query ?? null,
      input?.sort ?? "updated",
      input?.page ?? 1,
      context.enabledTypes,
    );
  });

const listReviewQueue = base
  .input(z.object({}).optional())
  .handler(({ context }) => {
    return reviewQueueList(context.db);
  });

const editLibrary = base
  .input(
    z.object({
      internalId: z.number().int().min(1),
      edit: z
        .object({
          status: z.enum(LIBRARY_STATUSES).optional(),
          score: z.number().min(0).max(10).nullable().optional(),
          progress: z.number().int().min(0).optional(),
        })
        .refine((edit) => Object.keys(edit).length > 0, {
          message: "empty edit",
        }),
    }),
  )
  .handler(async ({ input, context }) => {
    await applyLibraryEdit(context.db, input.internalId, input.edit);
    return { ok: true };
  });

const resolveQueue = base
  .input(
    z.object({
      entryId: z.number().int().min(1),
      internalId: z.number().int().min(1).nullable(),
    }),
  )
  .handler(async ({ input, context }) => {
    await resolveReviewEntry(context.db, input.entryId, input.internalId);
    return { ok: true };
  });

const scope = base.input(z.object({}).optional()).handler(({ context }) => {
  return { types: [...context.enabledTypes] };
});

const forYou = base
  .input(
    z.object({
      type: z.enum(["anime", "manga"]),
      filters: CatalogFiltersSchema,
      nsfw: z.boolean().default(false),
    }),
  )
  .handler(async ({ input, context }) => {
    if (!context.enabledTypes.has(input.type)) {
      return {
        rows: [],
        members: 0,
        needsEmbeddings: false,
        weights: context.weights,
      };
    }

    // the type facet and the nsfw toggle live outside the pool filters
    const filters = input.filters;
    const poolFilters =
      filters === undefined
        ? undefined
        : {
            format: filters.format,
            status: filters.status,
            country: filters.country,
            genres: filters.genres,
            genreMode: filters.genreMode,
            genresNot: filters.genresNot,
            yearFrom: filters.yearFrom,
            yearTo: filters.yearTo,
            minScore: filters.minScore,
          };

    const fingerprint = await libraryFingerprint(context.db);
    const payload = await forYouQuery(
      context.db,
      input.type,
      context.weights,
      fingerprint,
      { filters: poolFilters, nsfw: input.nsfw },
    );

    return {
      rows: payload.rows,
      members: payload.members,
      needsEmbeddings: payload.members > 0 && payload.rows.length === 0,
      weights: context.weights,
    };
  });

export const appRouter = {
  search: searchQuery,
  browse,
  facets,
  media,
  foryou: forYou,
  scope,
  library: {
    list: listLibrary,
    queue: listReviewQueue,
    edit: editLibrary,
    resolve: resolveQueue,
  },
};

export type AppRouter = typeof appRouter;
