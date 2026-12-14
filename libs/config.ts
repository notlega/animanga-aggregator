import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { ANIME_PROVIDERS, MANGA_PROVIDERS } from "./consts";

export const WeightsSchema = z.object({
  /** genre jaccard weight */
  genres: z.number().min(0).default(1.5),

  /** rank weighted tag overlap weight */
  tags: z.number().min(0).default(2.0),

  /** studio overlap weight */
  studios: z.number().min(0).default(1.0),

  /** staff jaccard weight */
  staff: z.number().min(0).default(1.0),

  /** synopsis embedding similarity weight, dormant until embeddings land */
  dense: z.number().min(0).default(1.5),
});

export type Weights = z.infer<typeof WeightsSchema>;

export const ConfigSchema = z.object({
  dataDir: z.string().default("data"),
  providers: z
    .object({ mal: z.object({ clientId: z.string().optional() }).optional() })
    .prefault({}),
  anime: z.discriminatedUnion("enabled", [
    z.object({
      enabled: z.literal(false),
    }),
    z.object({
      enabled: z.literal(true),
      providers: z.array(z.enum(ANIME_PROVIDERS)),
    }),
  ]),
  manga: z.discriminatedUnion("enabled", [
    z.object({
      enabled: z.literal(false),
    }),
    z.object({
      enabled: z.literal(true),
      providers: z.array(z.enum(MANGA_PROVIDERS)),
    }),
  ]),
  weights: WeightsSchema.prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;

// resolves from the working directory like every other runtime path, so bundle depth is irrelevant
const CONFIG_PATH = join(process.cwd(), "config.json");

/**
 * reads and validates config.json
 *
 * @returns the parsed config with weights normalised
 * @throws {Error} "config.json not found" when the file is missing
 * @throws {SyntaxError} when the file is not valid JSON
 * @throws {ZodError} when the file violates the schema
 */
export function loadConfig(): Config {
  let raw: string;

  try {
    raw = readFileSync(CONFIG_PATH, "utf-8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error("config.json not found — copy config.example.json");
    }

    throw error;
  }

  const parsed = ConfigSchema.parse(JSON.parse(raw));

  return parsed;
}
