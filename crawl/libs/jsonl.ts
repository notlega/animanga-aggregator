import { appendFile, open, stat, truncate } from "node:fs/promises";

/** one page batch of around 50 entries sits well inside this */
const TAIL_WINDOW_BYTES = 256 * 1024;

/**
 * appends entries as one JSON object per line
 *
 * @param outPath - the JSONL file to append to
 * @param entries - serialisable entries, an empty batch is a no-op
 */
export async function appendEntries(
  outPath: string,
  entries: readonly unknown[],
): Promise<void> {
  if (entries.length === 0) {
    return;
  }

  const blob = `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;

  await appendFile(outPath, blob, "utf-8");
}

/**
 * repairs a partial trailing line after a mid-append crash
 *
 * reads at most the last 256 KiB (one page batch tops out around 200 KiB) and
 * truncates at the last complete newline. a file with no newline in the window
 * is truncated to zero. complete but corrupt lines are build-db problem, zod
 * catches them at import
 *
 * @param outPath - the JSONL file to repair
 * @returns bytes removed, 0 when the tail was already clean
 */
export async function repairTail(outPath: string): Promise<number> {
  const { size } = await stat(outPath);

  if (size === 0) {
    return 0;
  }

  const handle = await open(outPath, "r");

  try {
    const windowSize = Math.min(size, TAIL_WINDOW_BYTES);
    const start = size - windowSize;
    const buffer = Buffer.alloc(windowSize);

    await handle.read(buffer, 0, windowSize, start);

    if (buffer[windowSize - 1] === 0x0a) {
      return 0;
    }

    const lastNewline = buffer.lastIndexOf(0x0a);
    const keepBytes = lastNewline === -1 ? 0 : start + lastNewline + 1;
    const removed = size - keepBytes;

    await truncate(outPath, keepBytes);

    console.error(
      `warning: truncated ${removed} bytes of partial line from ${outPath}`,
    );

    return removed;
  } finally {
    await handle.close();
  }
}
