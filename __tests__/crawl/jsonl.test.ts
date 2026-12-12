import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendEntries, readLines, repairTail } from "@crawl/libs/jsonl";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jsonl-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("appendEntries", () => {
  it("escapes unicode line separators so lines stay intact", async () => {
    const path = join(dir, "out.jsonl");
    const entry = { synopsis: "a\u2028b\u2029c" };

    await appendEntries(path, [entry]);

    const raw = await readFile(path, "utf-8");

    expect(raw).toBe('{"synopsis":"a\\u2028b\\u2029c"}\n');
  });

  it("round-trips unicode line separators through read and parse", async () => {
    const path = join(dir, "out.jsonl");

    await appendEntries(path, [{ synopsis: "a\u2028b\u2029c" }]);

    const lines: string[] = [];

    for await (const line of readLines(path)) {
      lines.push(line);
    }

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual({ synopsis: "a\u2028b\u2029c" });
  });

  it("writes nothing for an empty batch", async () => {
    const path = join(dir, "out.jsonl");

    await appendEntries(path, []);

    await expect(readFile(path, "utf-8")).rejects.toThrow(/ENOENT/);
  });
});

describe("readLines", () => {
  it("keeps multibyte characters intact across chunk boundaries", async () => {
    const path = join(dir, "out.jsonl");
    const entry = { synopsis: "正チャンの冒険".repeat(100000) };

    await appendEntries(path, [entry]);

    const lines: string[] = [];

    for await (const line of readLines(path)) {
      lines.push(line);
    }

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).synopsis).toBe(entry.synopsis);
  });

  it("yields a trailing line without a newline", async () => {
    const path = join(dir, "out.jsonl");

    await writeFile(path, '{"a":1}\n{"b":2}');

    const lines: string[] = [];

    for await (const line of readLines(path)) {
      lines.push(line);
    }

    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
  });
});

describe("repairTail", () => {
  it("leaves a clean tail untouched", async () => {
    const path = join(dir, "out.jsonl");

    await writeFile(path, '{"a":1}\n{"b":2}\n');

    expect(await repairTail(path)).toBe(0);
  });

  it("truncates a partial trailing line up to the last newline", async () => {
    const path = join(dir, "out.jsonl");

    await writeFile(path, '{"a":1}\n{"b":');

    expect(await repairTail(path)).toBe(5);
    expect(await readFile(path, "utf-8")).toBe('{"a":1}\n');
  });
});
