import { describe, expect, it } from 'vitest'
import { cosine, decodeVector, encodeVector } from '@/lib/embeddings'

describe('cosine', () => {
  it('is 1 for identical vectors', () => {
    expect(cosine([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6)
  })

  it('is 0 for orthogonal vectors and -1 for opposite ones', () => {
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0, 6)
    expect(cosine([1, 2], [-1, -2])).toBeCloseTo(-1, 6)
  })

  it('handles a zero vector without dividing by zero', () => {
    expect(cosine([0, 0], [1, 2])).toBe(0)
  })

  it('compares only the overlapping prefix', () => {
    expect(cosine([1, 0, 99], [1, 0])).toBeCloseTo(1, 6)
  })
})

describe('vector storage', () => {
  it('round-trips a Float32Array through Bytes', () => {
    const original = new Float32Array([0.1, -0.2, 0.3, 0.4])
    const bytes = encodeVector(original)
    const back = decodeVector(bytes)!
    expect(Array.from(back)).toEqual(Array.from(original))
    expect(bytes.buffer).toBeInstanceOf(ArrayBuffer)
  })

  it('returns null for empty or too-short input', () => {
    expect(decodeVector(null)).toBeNull()
    expect(decodeVector(undefined)).toBeNull()
    expect(decodeVector(new Uint8Array([1, 2]))).toBeNull()
  })

  it('tolerates a byte length that is not a multiple of four', () => {
    const bytes = encodeVector(new Float32Array([1, 2]))
    const padded = new Uint8Array([...bytes, 9, 9, 9])
    expect(decodeVector(padded)!.length).toBe(2)
  })
})
