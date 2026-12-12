import { execSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ConfigSchema } from "@libs/config";

const helpMessage = `
USAGE: generate-config-schema [--help]
regenerates config.schema.json from the zod config schema

  --help - prints this help message

EXAMPLES:
  generate-config-schema
`;

async function main() {
  if (process.argv.includes("--help")) {
    console.info(helpMessage);

    process.exit(0);
  }

  const fileName = "config.schema.json";
  const filePath = join(import.meta.dirname, "..", fileName);
  const configJSON = ConfigSchema.toJSONSchema({
    target: "draft-07",
    io: "input",
  });
  const strConfigJSON = JSON.stringify(configJSON);

  await writeFile(filePath, strConfigJSON);
  execSync(`biome check --write ${filePath}`);
}

await main();
