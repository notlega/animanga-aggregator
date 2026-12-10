import { z } from "zod";

const WeightsSchema = z.object({
  genres: z.number().min(0).default(1.0),
  tags: z.number().min(0).default(2.0),
  studios: z.number().min(0).default(1.5),
  staff: z.number().min(0).default(1.5),
  themes: z.number().min(0).default(1.5),
  dense: z.number().min(0).default(1.0),
});

const ConfigSchema = z.object({
  dataDir: z.string().default("data"),
  providers: z.object({ mal: z.object({ clientId: z.string().optional() }) }),
  anime: z.discriminatedUnion("enabled", [
    z.object({
      enabled: z.literal(false),
    }),
    z.object({
      enabled: z.literal(true),
      providers: z.array(z.enum(["anilist", "mal", "anidb"])),
    }),
  ]),
  manga: z.discriminatedUnion("enabled", [
    z.object({
      enabled: z.literal(false),
    }),
    z.object({
      enabled: z.literal(true),
      providers: z.array(z.enum(["anilist", "mal", "mangabaka", "comick"])),
    }),
  ]),
  weights: WeightsSchema.prefault({}),
});

function loadConfig(raw: unknown): Config {
  const parsedConfig = ConfigSchema.parse(raw);
  const parsedWeights = WeightsSchema.parse(parsedConfig.weights ?? {});

  return {
    ...parsedConfig,
    weights: parsedWeights,
  };
}

export type Config = z.infer<typeof ConfigSchema>;
export { ConfigSchema, loadConfig, WeightsSchema };
