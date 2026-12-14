import { type Kysely, sql, type Transaction } from "kysely";

import type { Database } from "./types";

/** how many rows between progress ticks */
const PROGRESS_TICK = 10000;

interface Component {
  /** the surviving internal id, anilist member or lowest id */
  canonical: number;

  /** every other member internal id, folded into the canonical row */
  members: number[];
}

export interface UnifyPlan {
  /** multi-member components found in the crosswalk */
  components: Component[];

  /** library rows whose internal id changes */
  libraryRows: number;

  /** library_sources rows whose internal id changes */
  sourceRows: number;

  /** review queue rows whose candidates or resolution change */
  queueRows: number;

  /** rows pruned, 0 without --prune */
  pruned: number;
}

export interface UnifyOptions {
  /** write the plan, false prints it only */
  apply: boolean;

  /** also delete non-canonical media rows */
  prune: boolean;
}

/**
 * resolves a union-find root with path compression
 *
 * @param parent - the parent map, fully initialised before use
 * @param id - the node to resolve
 * @returns the component root
 */
function find(parent: Map<number, number>, id: number): number {
  let root = id;

  while (parent.get(root) !== root) {
    root = parent.get(root) as number;
  }

  let current = id;

  while (parent.get(current) !== current) {
    const next = parent.get(current) as number;

    parent.set(current, root);
    current = next;
  }

  return root;
}

/**
 * joins two components in the union-find
 *
 * @param parent - the parent map, fully initialised before use
 * @param a - one member
 * @param b - the other member
 */
function union(parent: Map<number, number>, a: number, b: number): void {
  const rootA = find(parent, a);
  const rootB = find(parent, b);

  if (rootA !== rootB) {
    parent.set(rootB, rootA);
  }
}

/**
 * picks the canonical member of a component
 *
 * the anilist member wins because it carries the richest metadata and every
 * catalog link is built around it, lowest internal id keeps reruns stable
 * otherwise; library rows always remap and never influence the choice
 *
 * @param providers - the owning provider per member internal id
 * @param members - the component members
 * @returns the canonical internal id
 */
function pickCanonical(
  providers: Map<number, string>,
  members: number[],
): number {
  const anilist = members.find((member) => providers.get(member) === "anilist");

  return anilist ?? Math.min(...members);
}

/**
 * finds multi-member components in the crosswalk
 *
 * two works join when they claim the same (provider, external_id) pair in
 * media_ids, so an anilist row and a mangabaka series link through their
 * shared anilist id
 *
 * @param db - the catalog database
 * @returns the components and the owning provider of every member
 */
async function findComponents(
  db: Kysely<Database>,
): Promise<{ components: Component[]; providers: Map<number, string> }> {
  const media = await db
    .selectFrom("media")
    .select(["internal_id", "provider"])
    .execute();

  const providers = new Map(
    media.map((row) => [row.internal_id, row.provider]),
  );

  const claims = await db
    .selectFrom("media_ids")
    .select(["provider", "external_id", "internal_id"])
    .execute();

  const byClaim = new Map<string, number[]>();

  for (const claim of claims) {
    const key = `${claim.provider}:${claim.external_id}`;
    const members = byClaim.get(key);

    if (members === undefined) {
      byClaim.set(key, [claim.internal_id]);
    } else if (!members.includes(claim.internal_id)) {
      members.push(claim.internal_id);
    }
  }

  const parent = new Map<number, number>();

  for (const id of providers.keys()) {
    parent.set(id, id);
  }

  for (const members of byClaim.values()) {
    for (let i = 1; i < members.length; i += 1) {
      union(parent, members[0], members[i]);
    }
  }

  const groups = new Map<number, number[]>();

  for (const id of providers.keys()) {
    const root = find(parent, id);
    const group = groups.get(root);

    if (group === undefined) {
      groups.set(root, [id]);
    } else {
      group.push(id);
    }
  }

  const components: Component[] = [];

  for (const members of groups.values()) {
    if (members.length > 1) {
      const canonical = pickCanonical(providers, members);

      components.push({
        canonical,
        members: members.filter((member) => member !== canonical),
      });
    }
  }

  return { components, providers };
}

/**
 * remaps the user data tables onto the canonical rows
 *
 * library and library_sources rows get the canonical internal id, review
 * queue candidates remap and dedupe, resolved ids remap the same way; rows
 * that would end up unchanged are left untouched
 *
 * @param trx - the unify transaction
 * @param remap - the internal id to canonical mapping
 * @returns the counts of remapped rows per table
 */
async function remapUserData(
  trx: Transaction<Database>,
  remap: Map<number, number>,
): Promise<{ libraryRows: number; sourceRows: number; queueRows: number }> {
  const library = await trx.selectFrom("library").selectAll().execute();

  const byInternalId = new Map(library.map((row) => [row.internal_id, row]));

  let libraryRows = 0;

  for (const row of library) {
    const canonical = remap.get(row.internal_id);

    if (canonical === undefined) {
      continue;
    }

    const canonicalRow = byInternalId.get(canonical);

    if (canonicalRow === undefined) {
      await trx
        .updateTable("library")
        .set({ internal_id: canonical })
        .where("internal_id", "=", row.internal_id)
        .execute();
    } else {
      // both twins tracked: fold into one row, furthest-wins progress,
      // divergent status or score flags needs_review like a re-import would
      const progress = Math.max(row.progress, canonicalRow.progress);
      const divergent =
        (row.status !== canonicalRow.status && row.status !== null) ||
        row.score !== canonicalRow.score;

      await trx
        .updateTable("library")
        .set({
          progress,
          needs_review: divergent ? 1 : canonicalRow.needs_review,
          updated_at: new Date().toISOString(),
        })
        .where("internal_id", "=", canonical)
        .execute();
      await trx
        .deleteFrom("library")
        .where("internal_id", "=", row.internal_id)
        .execute();
    }

    libraryRows += 1;
  }

  const sources = await trx
    .selectFrom("library_sources")
    .select("internal_id")
    .execute();

  let sourceRows = 0;

  for (const row of sources) {
    const canonical = remap.get(row.internal_id);

    if (canonical !== undefined) {
      await trx
        .updateTable("library_sources")
        .set({ internal_id: canonical })
        .where("internal_id", "=", row.internal_id)
        .execute();

      sourceRows += 1;
    }
  }

  const queue = await trx.selectFrom("review_queue").selectAll().execute();
  let queueRows = 0;

  for (const row of queue) {
    const stored = JSON.parse(String(row.candidates)) as number[];
    const candidates = stored.map((id) => remap.get(id) ?? id);
    const deduped = [...new Set(candidates)];
    const resolved =
      row.resolved_internal_id === null
        ? null
        : (remap.get(row.resolved_internal_id) ?? row.resolved_internal_id);

    const changed =
      resolved !== row.resolved_internal_id || deduped.length !== stored.length;

    if (changed) {
      await trx
        .updateTable("review_queue")
        .set({
          candidates: JSON.stringify(deduped),
          resolved_internal_id: resolved,
        })
        .where("id", "=", row.id)
        .execute();

      queueRows += 1;
    }
  }

  return { libraryRows, sourceRows, queueRows };
}

/**
 * unions the member feature rows into the canonical row
 *
 * only mapped genres and tags carry recs mass, so unmapped tag rows stay on
 * the member; media_tags keeps provider and raw labels through the merge
 *
 * @param trx - the unify transaction
 * @param canonical - the surviving row
 * @param members - the rows folded in
 */
async function mergeFeatures(
  trx: Transaction<Database>,
  canonical: number,
  members: number[],
): Promise<void> {
  for (const member of members) {
    const genres = await trx
      .selectFrom("media_genres")
      .selectAll()
      .where("internal_id", "=", member)
      .execute();

    for (const genre of genres) {
      await trx
        .insertInto("media_genres")
        .values({
          internal_id: canonical,
          canonical_id: genre.canonical_id,
          provider: genre.provider,
          raw: genre.raw,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    const tags = await trx
      .selectFrom("media_tags")
      .selectAll()
      .where("internal_id", "=", member)
      .where("canonical_id", "is not", null)
      .execute();

    for (const tag of tags) {
      await trx
        .insertInto("media_tags")
        .values({
          internal_id: canonical,
          canonical_id: tag.canonical_id,
          provider: tag.provider,
          raw: tag.raw,
          rank: tag.rank,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    const people = await trx
      .selectFrom("media_people")
      .selectAll()
      .where("internal_id", "=", member)
      .execute();

    for (const person of people) {
      await trx
        .insertInto("media_people")
        .values({
          internal_id: canonical,
          person: person.person,
          role: person.role,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
  }
}

/**
 * counts the user data rows the plan would touch
 *
 * @param db - the catalog database
 * @param components - the found components
 * @returns the plan with zero pruned rows
 */
async function planRemaps(
  db: Kysely<Database>,
  components: Component[],
): Promise<UnifyPlan> {
  const touched = new Set(components.flatMap((component) => component.members));

  let libraryRows = 0;
  let sourceRows = 0;
  let queueRows = 0;

  if (touched.size > 0) {
    const library = await db
      .selectFrom("library")
      .select("internal_id")
      .execute();

    libraryRows = library.filter((row) => touched.has(row.internal_id)).length;

    const sources = await db
      .selectFrom("library_sources")
      .select("internal_id")
      .execute();

    sourceRows = sources.filter((row) => touched.has(row.internal_id)).length;

    const queue = await db.selectFrom("review_queue").selectAll().execute();

    for (const row of queue) {
      const stored = JSON.parse(String(row.candidates)) as number[];
      const touchesCandidates = stored.some((id) => touched.has(id));
      const touchesResolved =
        row.resolved_internal_id !== null &&
        touched.has(row.resolved_internal_id);

      if (touchesCandidates || touchesResolved) {
        queueRows += 1;
      }
    }
  }

  return { components, libraryRows, sourceRows, queueRows, pruned: 0 };
}

/**
 * unifies cross-provider duplicate works in the catalog
 *
 * finds components in the media_ids crosswalk, picks a canonical row per
 * component, remaps library and queue pointers, unions feature rows and
 * optionally prunes the non-canonical rows. everything runs in one
 * transaction, every query on the transaction handle
 *
 * @param db - the catalog database
 * @param options - apply and prune flags
 * @returns the executed or planned report
 */
export async function unify(
  db: Kysely<Database>,
  options: UnifyOptions,
): Promise<UnifyPlan> {
  const { components } = await findComponents(db);

  console.info(`found ${components.length} components`);

  if (!options.apply) {
    return planRemaps(db, components);
  }

  return db.transaction().execute(async (trx) => {
    // library_sources rows reference the member library row being folded or
    // remapped, so fk checks must wait until every pointer reaches its final
    // state at commit
    await sql`pragma defer_foreign_keys = on`.execute(trx);

    const remap = new Map<number, number>();

    for (const component of components) {
      for (const member of component.members) {
        remap.set(member, component.canonical);
      }
    }

    const counts = await remapUserData(trx, remap);

    let merged = 0;

    for (const component of components) {
      await mergeFeatures(trx, component.canonical, component.members);

      merged += 1;

      if (merged % PROGRESS_TICK === 0) {
        console.info(`merged ${merged} components`);
      }
    }

    let pruned = 0;

    if (options.prune) {
      for (const component of components) {
        for (const member of component.members) {
          await trx
            .deleteFrom("media_genres")
            .where("internal_id", "=", member)
            .execute();
          await trx
            .deleteFrom("media_tags")
            .where("internal_id", "=", member)
            .execute();
          await trx
            .deleteFrom("media_people")
            .where("internal_id", "=", member)
            .execute();

          const claims = await trx
            .selectFrom("media_ids")
            .selectAll()
            .where("internal_id", "=", member)
            .execute();

          for (const claim of claims) {
            await trx
              .insertInto("media_ids")
              .values({
                internal_id: component.canonical,
                provider: claim.provider,
                external_id: claim.external_id,
              })
              .onConflict((oc) => oc.doNothing())
              .execute();
          }

          await trx
            .deleteFrom("media_ids")
            .where("internal_id", "=", member)
            .execute();
          await trx
            .deleteFrom("media")
            .where("internal_id", "=", member)
            .execute();

          pruned += 1;

          if (pruned % PROGRESS_TICK === 0) {
            console.info(`pruned ${pruned} rows`);
          }
        }
      }
    }

    return { components, ...counts, pruned };
  });
}
