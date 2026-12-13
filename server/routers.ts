import { LIBRARY_STATUSES } from "@db/types";
import { applyLibraryEdit, resolveReviewEntry } from "@library/edit";
import { os } from "@orpc/server";
import { similar } from "@recs/engine";
import type { ServerContext } from "@server/context";
import {
  browsePage,
  libraryList,
  mediaDetail,
  reviewQueueList,
} from "@server/queries";
import { z } from "zod";

const base = os.$context<ServerContext>();

const searchQuery = base
  .input(
    z.object({
      query: z.string().min(1).max(200),
      limit: z.number().int().min(1).max(50).default(20),
    }),
  )
  .handler(async ({ input, context }) => {
    const ids = context.search.search(input.query, input.limit);

    if (ids.length === 0) {
      return [];
    }

    return context.db
      .selectFrom("media")
      .select([
        "internal_id",
        "provider",
        "type",
        "title_romaji",
        "title_english",
        "title_native",
        "cover_url",
        "score",
        "popularity",
      ])
      .where("internal_id", "in", ids)
      .execute();
  });

const browse = base
  .input(z.object({ page: z.number().int().min(1).default(1) }))
  .handler(async ({ input, context }) => {
    return browsePage(context.db, input.page);
  });

const media = base
  .input(z.object({ internalId: z.number().int().min(1) }))
  .handler(async ({ input, context }) => {
    const detail = await mediaDetail(context.db, input.internalId);

    if (detail === null) {
      return null;
    }

    const recs = await similar(context.db, input.internalId, {
      weights: context.weights,
      limit: 20,
    });

    return { detail, similar: recs, weights: context.weights };
  });

const listLibrary = base
  .input(
    z
      .object({
        query: z.string().min(1).max(100).optional(),
      })
      .optional(),
  )
  .handler(({ input, context }) => {
    return libraryList(context.db, input?.query ?? null);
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

export const appRouter = {
  search: searchQuery,
  browse,
  media,
  library: {
    list: listLibrary,
    queue: listReviewQueue,
    edit: editLibrary,
    resolve: resolveQueue,
  },
};

export type AppRouter = typeof appRouter;
