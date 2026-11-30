import { getEnv } from './env'

/**
 * Local, offline embeddings. The model is @huggingface/transformers'
 * all-MiniLM-L6-v2 (~23 MB, quantised), loaded once per process.
 *
 * Everything here is optional by design: when the package or the model is
 * unavailable, `embed()` returns null and the matcher stays deterministic.
 * That is what lets the same code run on a machine with no network and on a
 * serverless function that cannot afford a 23 MB cold start.
 */

export const EMBEDDING_MODEL = 'Xenova/all-MiniLM-L6-v2'

type Extractor = (text: string, options: Record<string, unknown>) => Promise<{ data: Float32Array }>

let extractorPromise: Promise<Extractor | null> | null = null
let status: 'unknown' | 'ready' | 'unavailable' = 'unknown'
let reason = ''

export function embeddingStatus(): { state: typeof status; reason: string; model: string } {
  return { state: status, reason, model: EMBEDDING_MODEL }
}

async function load(): Promise<Extractor | null> {
  const mode = getEnv().EMBEDDINGS
  if (mode === 'off') {
    status = 'unavailable'
    reason = 'EMBEDDINGS=off'
    return null
  }

  try {
    // Runtime specifier: the bundler must not try to resolve an optional dep.
    const specifier = '@huggingface/transformers'
    const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ specifier)) as {
      pipeline: (task: string, model: string, options: Record<string, unknown>) => Promise<Extractor>
    }
    const extractor = await mod.pipeline('feature-extraction', EMBEDDING_MODEL, { dtype: 'q8' })
    status = 'ready'
    reason = ''
    return extractor
  } catch (error) {
    status = 'unavailable'
    reason = (error as Error).message
    if (mode === 'on') throw error
    console.warn(`[careerpilot] embeddings unavailable, using deterministic scoring: ${reason}`)
    return null
  }
}

function extractor(): Promise<Extractor | null> {
  if (!extractorPromise) extractorPromise = load()
  return extractorPromise
}

export async function embed(text: string): Promise<Float32Array | null> {
  if (!text.trim()) return null
  const model = await extractor()
  if (!model) return null
  const output = await model(text.slice(0, 4000), { pooling: 'mean', normalize: true })
  return output.data
}

export function cosine(a: Float32Array | number[], b: Float32Array | number[]): number {
  const n = Math.min(a.length, b.length)
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (na === 0 || nb === 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/** Float32Array → Bytes for storage in SQLite. */
export function encodeVector(vector: Float32Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(vector.byteLength)
  copy.set(new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength))
  return copy
}

/** Bytes → Float32Array. Tolerates a length that is not a multiple of 4. */
export function decodeVector(bytes: Uint8Array | null | undefined): Float32Array | null {
  if (!bytes || bytes.byteLength < 4) return null
  const view = bytes.byteOffset % 4 === 0
    ? new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4))
    : new Float32Array(new Uint8Array(bytes).buffer)
  return view
}
