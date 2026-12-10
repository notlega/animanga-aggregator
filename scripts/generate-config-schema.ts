import { execSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ConfigSchema } from "../src/config";

const main = async () => {
  const fileName = "config.schema.json";
  const filePath = join(import.meta.dirname, "..", fileName);
  const configJSON = ConfigSchema.toJSONSchema({
    target: "draft-07",
    io: "input",
  });
  const strConfigJSON = JSON.stringify(configJSON);

  await writeFile(filePath, strConfigJSON);
  execSync(`biome check --write ${filePath}`);
};

await main();
