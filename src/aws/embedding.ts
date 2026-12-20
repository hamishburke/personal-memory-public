import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

declare const PM_BUNDLED_MODEL: boolean;

// Source runs read the locked dependency. CDK copies only data and licences to the MCP asset.
function loadModel() {
  const dir = typeof PM_BUNDLED_MODEL !== 'undefined' && PM_BUNDLED_MODEL
    ? fileURLToPath(new URL('./model/', import.meta.url))
    : dirname(createRequire(import.meta.url).resolve('@jigyasudham/veto-model/model.json'));
  const tokens: Record<string, number> = JSON.parse(readFileSync(join(dir, 'tokenizer.json'), 'utf8')).model.vocab;
  const vocab = new Map(Object.entries(tokens));
  const weights = new Int8Array(readFileSync(join(dir, 'embeddings.int8.bin')));
  const data = readFileSync(join(dir, 'scales.f32.bin'));
  const scales = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  if (weights.length !== vocab.size * DIM || scales.length !== vocab.size) throw Error('Invalid retrieval model');
  return { vocab, weights, scales };
}

const DIM = 256;
let model: ReturnType<typeof loadModel> | undefined;

// Lowercase BERT WordPiece, no special tokens. Skip unknown words as in the model’s reference vectors.
function pieces(word: string, vocab: Map<string, number>): number[] {
  const chars = Array.from(word);
  if (chars.length > 100) return [];
  const ids: number[] = [];
  for (let start = 0; start < chars.length;) {
    let end = chars.length;
    for (; end > start; end--) {
      const id = vocab.get((start ? '##' : '') + chars.slice(start, end).join(''));
      if (id !== undefined) { ids.push(id); break; }
    }
    if (end === start) return [];
    start = end;
  }
  return ids;
}

export function embed(text: string): Float32Array {
  const { vocab, weights, scales } = model ??= loadModel();
  const normalized = text.replace(/[\t\r\n]/g, ' ').replace(/[\p{Cc}\p{Cf}\uFFFD]/gu, '')
    .toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')
    .replace(/([\p{Script=Han}\p{P}!-/:-@\x5b-\x60{-~])/gu, ' $1 ');
  const vector = new Float32Array(DIM);
  for (const word of normalized.split(/\s+/u)) {
    if (!word) continue;
    for (const id of pieces(word, vocab)) {
      const scale = scales[id]!;
      for (let i = 0; i < DIM; i++) vector[i] = vector[i]! + weights[id * DIM + i]! * scale;
    }
  }
  // L2 normalisation cancels the divisor of the mean.
  const norm = Math.sqrt(dot(vector, vector));
  if (norm) for (let i = 0; i < DIM; i++) vector[i] = vector[i]! / norm;
  return vector;
}

export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < DIM; i++) sum += a[i]! * b[i]!;
  return sum;
}
