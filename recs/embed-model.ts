import {
  env,
  type FeatureExtractionPipeline,
  pipeline,
} from "@huggingface/transformers";

import { EMBED_DIMS } from "./embeddings";

let embedder: FeatureExtractionPipeline | null = null;

type Tokenizer = (text: string) => { input_ids: { data: ArrayLike<number> } };

/**
 * loads the bge small int8 onnx model, reloaded after each recycle
 * device is pinned to cpu because auto fails hard on linux runners without
 * cuda, and q8 loads the 34mb model_quantized.onnx weights; each session
 * runs one intra-op thread because two workers per two cores leaves the
 * other two cores free for the runner agent (pegging all vcpu starves it
 * into the "lost communication" failure at 113m of a 107m job)
 *
 * @returns the shared feature extraction pipeline
 */
export async function loadEmbedder(): Promise<FeatureExtractionPipeline> {
  if (embedder === null) {
    env.cacheDir = "data/models";

    embedder = await pipeline(
      "feature-extraction",
      "Xenova/bge-small-en-v1.5",
      {
        dtype: "q8",
        device: "cpu",
        session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
      },
    );
  }

  return embedder;
}

/**
 * counts real model tokens per text, the batching budget basis
 *
 * the char estimate undercounted cjk by up to 3x (kana runs ~0.9 chars per
 * token, cjk synopses measure 2.15 mean vs 3.39 for ascii); real counts also
 * make every batch shape distinct, which is why the session needs periodic
 * recycling - see recycleEmbedder
 *
 * @param texts - the texts to count, order preserved
 * @returns one raw token count per text, uncapped
 */
export async function tokenCounts(texts: string[]): Promise<number[]> {
  if (texts.length === 0) {
    return [];
  }

  const model = await loadEmbedder();
  const tokenizer = (model as unknown as { tokenizer: Tokenizer }).tokenizer;

  return texts.map((text) => tokenizer(text).input_ids.data.length);
}

/**
 * releases the onnx sessions and their arena so the next load starts fresh
 *
 * the ort arena allocates a block per distinct batch shape and never returns
 * one, so a long pass grows unbounded (measured ~43mb per worker per chunk
 * locally); recycling every few chunks bounds the peak
 */
export async function recycleEmbedder(): Promise<void> {
  await embedder?.dispose();
  embedder = null;
}

/**
 * embeds a batch of texts with cls pooling and l2 normalisation, the bge
 * family recipe
 *
 * @param texts - the texts to embed, order preserved
 * @returns one normalised float vector per text
 */
export async function embedTexts(texts: string[]): Promise<Float32Array[]> {
  if (texts.length === 0) {
    return [];
  }

  const model = await loadEmbedder();
  const tensor = await model(texts, { pooling: "cls", normalize: true });
  const rows = tensor.dims[0] as number;

  if (rows !== texts.length || (tensor.dims[1] as number) !== EMBED_DIMS) {
    throw new Error(`unexpected embedding shape ${tensor.dims.join("x")}`);
  }

  const data = tensor.data as Float32Array;
  const results: Float32Array[] = [];

  for (let row = 0; row < rows; row += 1) {
    results.push(
      new Float32Array(data.subarray(row * EMBED_DIMS, (row + 1) * EMBED_DIMS)),
    );
  }

  return results;
}
