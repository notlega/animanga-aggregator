import { type Kysely, sql, type Transaction } from "kysely";

import type { Database } from "./types";

/** remap rows per staging insert batch */
const STAGE_BATCH = 1000;

interface Component {
  /** the surviving internal id, anilist then mal by rank, else lowest id */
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

  /** member vectors re-homed onto canonical rows, 0 without --prune */
  embeddingRows: number;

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
 * catalog link is built around it; mal outranks mangabaka because mal ids
 * are the import key and the media_mal_stats key, and mangabaka exists to
 * cover the works the other two lack; lowest internal id keeps reruns
 * stable otherwise; library rows always remap and never influence the choice
 *
 * @param providers - the owning provider per member internal id
 * @param members - the component members
 * @returns the canonical internal id
 */
function pickCanonical(
  providers: Map<number, string>,
  members: number[],
): number {
  for (const provider of ["anilist", "mal"]) {
    const member = members.find((id) => providers.get(id) === provider);

    if (member !== undefined) {
      return member;
    }
  }

  return Math.min(...members);
}

/**
 * finds multi-member components in the crosswalk
 *
 * two works join when they claim the same (provider, external_id) pair in
 * media_ids and both are the same media type, so an anilist row and a
 * mangabaka series link through their shared anilist id; mal anime and manga
 * ids are separate namespaces that share one number range, so a shared mal
 * claim across types is a coincidence, not the same work
 *
 * @param db - the catalog database
 * @returns the components and the owning provider of every member
 */
async function findComponents(
  db: Kysely<Database>,
): Promise<{ components: Component[]; providers: Map<number, string> }> {
  const media = await db
    .selectFrom("media")
    .select(["internal_id", "provider", "type"])
    .execute();

  const providers = new Map(
    media.map((row) => [row.internal_id, row.provider]),
  );

  const types = new Map(media.map((row) => [row.internal_id, row.type]));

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
    const byType = new Map<string, number[]>();

    for (const member of members) {
      const type = types.get(member);

      if (type === undefined) {
        continue;
      }

      const group = byType.get(type);

      if (group === undefined) {
        byType.set(type, [member]);
      } else {
        group.push(member);
      }
    }

    for (const group of byType.values()) {
      for (let i = 1; i < group.length; i += 1) {
        union(parent, group[0], group[i]);
      }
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

      libraryRows += 1;

      continue;
    }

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
 * re-homes member embeddings onto their canonical row
 *
 * only runs under --prune: without pruning the member rows survive and their
 * vectors stay valid, so moving them would force a re-embed. tombstoned
 * members keep their library references but lose the vector; the next delta
 * pass re-embeds them
 *
 * @param trx - the unify transaction
 * @returns the count of re-homed vectors
 */
async function remapEmbeddings(trx: Transaction<Database>): Promise<number> {
  const result = await sql`
    insert into media_embeddings (internal_id, vector)
    select m.canonical, e.vector
    from media_embeddings e
    join unify_members m on m.member = e.internal_id
    where not exists (
      select 1 from media_embeddings c where c.internal_id = m.canonical
    )
    on conflict do nothing
  `.execute(trx);

  const inserted = Number(result.numAffectedRows ?? 0n);

  await sql`
    delete from media_embeddings
    where internal_id in (select member from unify_members)
  `.execute(trx);

  return inserted;
}

/**
 * stages the member to canonical mapping in a temp table
 *
 * one table serves the merge and prune passes as a join side, so neither
 * pass needs a per-member statement
 *
 * @param trx - the unify transaction
 * @param remap - the internal id to canonical mapping
 */
async function stageRemap(
  trx: Transaction<Database>,
  remap: Map<number, number>,
): Promise<void> {
  await sql`
    create temp table unify_members (
      member integer primary key,
      canonical integer not null
    )
  `.execute(trx);

  let batch: [number, number][] = [];

  for (const [member, canonical] of remap) {
    batch.push([member, canonical]);

    if (batch.length === STAGE_BATCH) {
      await insertRemapBatch(trx, batch);

      batch = [];
    }
  }

  if (batch.length > 0) {
    await insertRemapBatch(trx, batch);
  }
}

/**
 * appends one batch of remap rows to the staging table
 *
 * @param trx - the unify transaction
 * @param batch - member and canonical id pairs
 */
async function insertRemapBatch(
  trx: Transaction<Database>,
  batch: [number, number][],
): Promise<void> {
  await sql`insert into unify_members (member, canonical) values ${sql.join(
    batch.map(([member, canonical]) => sql`(${member}, ${canonical})`),
    sql`, `,
  )}`.execute(trx);
}

/**
 * unions the member feature rows into the canonical rows
 *
 * set statements join the staging table, so the whole pass costs three
 * statements regardless of member count. select distinct dedupes identical
 * rows contributed by several members and or-ignore keeps rows the
 * canonical row already has, matching the per-row or-ignore contract
 *
 * @param trx - the unify transaction
 */
async function mergeFeatures(trx: Transaction<Database>): Promise<void> {
  await sql`
    insert or ignore into media_genres (internal_id, canonical_id, provider, raw)
    select distinct m.canonical, g.canonical_id, g.provider, g.raw
    from media_genres g
    join unify_members m on m.member = g.internal_id
  `.execute(trx);

  await sql`
    insert or ignore into media_tags (internal_id, canonical_id, provider, raw, rank)
    select distinct m.canonical, t.canonical_id, t.provider, t.raw, t.rank
    from media_tags t
    join unify_members m on m.member = t.internal_id
    where t.canonical_id is not null
  `.execute(trx);

  await sql`
    insert or ignore into media_people (internal_id, person, role)
    select distinct m.canonical, p.person, p.role
    from media_people p
    join unify_members m on m.member = p.internal_id
  `.execute(trx);
}

/**
 * prunes every staged member row
 *
 * claims re-home to the canonical row before the member claims delete, so
 * the crosswalk never loses a provider link. select distinct folds claims
 * shared by several members into one row, the unique claim index absorbs
 * the rest against claims the canonical row already holds
 *
 * @param trx - the unify transaction
 */
async function pruneMembers(trx: Transaction<Database>): Promise<void> {
  await sql`delete from media_genres where internal_id in (select member from unify_members)`.execute(
    trx,
  );
  await sql`delete from media_tags where internal_id in (select member from unify_members)`.execute(
    trx,
  );
  await sql`delete from media_people where internal_id in (select member from unify_members)`.execute(
    trx,
  );

  await sql`
    insert or ignore into media_ids (internal_id, provider, external_id)
    select distinct m.canonical, c.provider, c.external_id
    from media_ids c
    join unify_members m on m.member = c.internal_id
  `.execute(trx);

  await sql`delete from media_ids where internal_id in (select member from unify_members)`.execute(
    trx,
  );
  await sql`delete from media where internal_id in (select member from unify_members)`.execute(
    trx,
  );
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

  return {
    components,
    libraryRows,
    sourceRows,
    queueRows,
    embeddingRows: 0,
    pruned: 0,
  };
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
    let embeddingRows = 0;

    if (remap.size > 0) {
      await stageRemap(trx, remap);
      await mergeFeatures(trx);

      console.info(`merged ${remap.size} members`);

      if (options.prune) {
        await pruneMembers(trx);
        embeddingRows = await remapEmbeddings(trx);

        console.info(`pruned ${remap.size} rows`);
      }

      await sql`drop table if exists unify_members`.execute(trx);
    }

    return {
      components,
      ...counts,
      embeddingRows,
      pruned: options.prune ? remap.size : 0,
    };
  });
}
