import { readFile } from "node:fs/promises";

import { z } from "zod";

export const TAXONOMY_PROVIDERS = [
  "anilist",
  "mal",
  "mangabaka",
  "anidb",
  "comick",
] as const;

export type TaxonomyProvider = (typeof TAXONOMY_PROVIDERS)[number];

export const TaxonomyKindSchema = z.enum([
  "genre",
  "tag",
  "demographic",
  "format",
]);

export type TaxonomyKind = z.infer<typeof TaxonomyKindSchema>;

const AliasesSchema = z.object(
  Object.fromEntries(
    TAXONOMY_PROVIDERS.map((p) => [p, z.array(z.string()).default([])]),
  ) as Record<TaxonomyProvider, z.ZodDefault<z.ZodArray<z.ZodString>>>,
);

export const TaxonomyEntrySchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "id must be kebab-case"),
  name: z.string().min(1),
  kind: TaxonomyKindSchema,
  adult: z.boolean().default(false),
  note: z.string().default(""),
  aliases: AliasesSchema.prefault({}),
});

export type TaxonomyEntry = z.infer<typeof TaxonomyEntrySchema>;

export const TaxonomyFileSchema = z
  .object({
    version: z.number().int().min(1).default(1),
    entries: z.array(TaxonomyEntrySchema),
  })
  .superRefine((file, ctx) => {
    const seenIds = new Set<string>();
    const seenLoose = new Map<string, string>();

    for (const entry of file.entries) {
      if (seenIds.has(entry.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["entries"],
          message: `duplicate taxonomy id: ${entry.id}`,
        });

        continue;
      }

      seenIds.add(entry.id);

      const labels = new Set<string>([
        entry.name,
        ...TAXONOMY_PROVIDERS.flatMap((p) => entry.aliases[p]),
      ]);

      for (const label of labels) {
        const key = normalizeLabel(label);
        const owner = seenLoose.get(key);

        if (owner && owner !== entry.id) {
          ctx.addIssue({
            code: "custom",
            path: ["entries"],
            message: `ambiguous label "${label}" (${entry.id}) collides with "${owner}"`,
          });

          continue;
        }

        seenLoose.set(key, entry.id);
      }
    }
  });

export type TaxonomyFile = z.infer<typeof TaxonomyFileSchema>;

export function normalizeLabel(label: string): string {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export interface TaxonomyMatch {
  id: string;
  kind: TaxonomyKind;
  adult: boolean;
}

export interface Taxonomy {
  entries: TaxonomyEntry[];
  match(provider: TaxonomyProvider, raw: string): TaxonomyMatch | null;
}

export function buildTaxonomy(file: TaxonomyFile): Taxonomy {
  const exact = new Map<string, TaxonomyMatch>();
  const loose = new Map<string, TaxonomyMatch>();

  for (const entry of file.entries) {
    const self: TaxonomyMatch = {
      id: entry.id,
      kind: entry.kind,
      adult: entry.adult,
    };

    const names = new Set<string>([entry.name]);

    for (const provider of TAXONOMY_PROVIDERS) {
      for (const alias of entry.aliases[provider]) names.add(alias);
    }

    for (const name of names) {
      const key = normalizeLabel(name);

      loose.set(key, self);
    }

    for (const provider of TAXONOMY_PROVIDERS) {
      for (const alias of entry.aliases[provider]) {
        exact.set(`${provider}:${alias.toLowerCase()}`, self);
      }
    }
  }

  return {
    entries: file.entries,
    match(provider, raw) {
      const exactHit = exact.get(`${provider}:${raw.toLowerCase()}`);

      if (exactHit) {
        return exactHit;
      }

      return loose.get(normalizeLabel(raw)) ?? null;
    },
  };
}

export async function loadTaxonomy(path: string): Promise<Taxonomy> {
  const raw = JSON.parse(await readFile(path, "utf8"));
  const file = TaxonomyFileSchema.parse(raw);

  return buildTaxonomy(file);
}
