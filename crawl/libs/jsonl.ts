import { appendFile, open, stat, truncate } from "node:fs/promises";

/** one page batch of around 50 entries sits well inside this */
const TAIL_WINDOW_BYTES = 256 * 1024;

/** read chunk size, small enough that a full 135 mb file never buffers whole */
const READ_CHUNK_BYTES = 1024 * 1024;

/**
 * escapes u+2028 and u+2029, valid json but node:readline splits on them
 *
 * @param line - the serialised entry
 * @returns the line with unicode line separators escaped
 */
function escapeLine(line: string): string {
  return line.replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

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

  const blob = `${entries
    .map((entry) => escapeLine(JSON.stringify(entry)))
    .join("\n")}\n`;

  await appendFile(outPath, blob, "utf-8");
}

/**
 * yields each line, splitting on raw newline bytes before utf-8 decoding
 *
 * node:readline also splits on u+2028/u+2029, which valid json strings can
 * contain, so byte-level splitting is the only safe read for jsonl. decoding
 * per line keeps multibyte characters intact across chunk boundaries
 *
 * @param path - the file to read
 * @returns lines without their newline
 */
export async function* readLines(path: string): AsyncGenerator<string> {
  const handle = await open(path, "r");
  const buffer = Buffer.alloc(READ_CHUNK_BYTES);
  let carry: Buffer = Buffer.alloc(0);

  try {
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length);

      if (bytesRead === 0) {
        break;
      }

      const chunk =
        carry.length === 0
          ? buffer.subarray(0, bytesRead)
          : Buffer.concat([carry, buffer.subarray(0, bytesRead)]);

      let start = 0;

      for (;;) {
        const newline = chunk.indexOf(0x0a, start);

        if (newline === -1) {
          break;
        }

        yield chunk.toString("utf-8", start, newline);
        start = newline + 1;
      }

      carry = Buffer.from(chunk.subarray(start));
    }

    if (carry.length > 0) {
      yield carry.toString("utf-8");
    }
  } finally {
    await handle.close();
  }
}

/**
 * streams the file's lines with their zero-based indexes
 *
 * @param path - the file to read
 * @yields a tuple of the line index and the line without its newline
 */
export async function* indexedLines(
  path: string,
): AsyncGenerator<[number, string]> {
  let index = 0;

  for await (const line of readLines(path)) {
    yield [index, line];

    index += 1;
  }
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
