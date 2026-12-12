import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { ANIME_PROVIDERS, MANGA_PROVIDERS } from "./consts";

export const WeightsSchema = z.object({
  genres: z.number().min(0).default(1.0),
  tags: z.number().min(0).default(2.0),
  studios: z.number().min(0).default(1.5),
  staff: z.number().min(0).default(1.5),
  themes: z.number().min(0).default(1.5),
  dense: z.number().min(0).default(1.0),
});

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

const CONFIG_PATH = join(import.meta.dirname, "..", "config.json");

/**
 * Reads and validates config.json.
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
