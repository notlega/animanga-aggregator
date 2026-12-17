/** bge small output width, fixed for the table layout */
export const EMBED_DIMS = 384;

/** quantisation ceiling for symmetric int8 so the scale byte stays positive */
const Q_MAX = 127;

/**
 * packs a unit vector as a 4 byte little endian scale followed by 384 int8
 * dims, cosine is scale invariant per vector so the quantisation error stays
 * below 0.4 percent of each component
 *
 * @param values - the normalised float vector
 * @returns the packed blob
 * @throws when the vector does not match EMBED_DIMS
 */
export function quantizeVector(values: Float32Array): Buffer {
  if (values.length !== EMBED_DIMS) {
    throw new Error(
      `embedding width ${values.length} does not match ${EMBED_DIMS}`,
    );
  }

  let peak = 0;

  for (let i = 0; i < EMBED_DIMS; i += 1) {
    const magnitude = Math.abs(values[i]);

    if (magnitude > peak) {
      peak = magnitude;
    }
  }

  const scale = peak === 0 ? 0 : peak / Q_MAX;
  const blob = Buffer.alloc(4 + EMBED_DIMS);

  blob.writeFloatLE(scale, 0);

  for (let i = 0; i < EMBED_DIMS; i += 1) {
    blob.writeInt8(scale === 0 ? 0 : Math.round(values[i] / scale), 4 + i);
  }

  return blob;
}

/**
 * unpacks a stored blob into an existing scratch array, no allocation per call
 *
 * @param blob - the packed vector
 * @param out - a EMBED_DIMS wide scratch array
 */
export function dequantizeVector(blob: Buffer, out: Float32Array): void {
  const scale = blob.readFloatLE(0);

  for (let i = 0; i < EMBED_DIMS; i += 1) {
    out[i] = blob.readInt8(4 + i) * scale;
  }
}

/**
 * cosine similarity of two equal length arrays, 0 when either norm is 0
 *
 * @param left - first vector
 * @param right - second vector
 * @returns the similarity in -1 to 1
 */
export function cosine(left: Float32Array, right: Float32Array): number {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;

  for (let i = 0; i < left.length; i += 1) {
    dot += left[i] * right[i];
    leftNorm += left[i] * left[i];
    rightNorm += right[i] * right[i];
  }

  if (leftNorm === 0 || rightNorm === 0) {
    return 0;
  }

  return dot / Math.sqrt(leftNorm * rightNorm);
}
