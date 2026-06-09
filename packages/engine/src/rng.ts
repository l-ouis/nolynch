/**
 * Deterministic, seedable PRNG. Given the same seed and the same sequence of
 * calls, it always produces the same output — which is what lets the whole
 * engine be replayable. Do not use for anything security-sensitive.
 */

/** Hash an arbitrary string seed into a 32-bit integer (xmur3). */
function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };
}

/** mulberry32 PRNG, returns floats in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Rng {
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [0, max). */
  int(max: number): number;
  /** Fisher–Yates shuffle, returns a new array. */
  shuffle<T>(items: readonly T[]): T[];
}

export function createRng(seed: string): Rng {
  const next = mulberry32(xmur3(seed)());
  const int = (max: number) => Math.floor(next() * max);
  return {
    next,
    int,
    shuffle<T>(items: readonly T[]): T[] {
      const arr = items.slice();
      for (let i = arr.length - 1; i > 0; i--) {
        const j = int(i + 1);
        const a = arr[i] as T;
        const b = arr[j] as T;
        arr[i] = b;
        arr[j] = a;
      }
      return arr;
    },
  };
}
