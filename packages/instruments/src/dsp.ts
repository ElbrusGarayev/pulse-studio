/** Small deterministic DSP blocks. Everything here is pure, so instruments can be tested in Node. */
export type Stereo = [Float32Array, Float32Array];

export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Seeded generator in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const midiHz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

export type FilterKind = 'lp' | 'hp' | 'bp';

/** RBJ biquad over a whole buffer, in place. */
export function biquad(x: Float32Array, kind: FilterKind, hz: number, q: number, sr: number): Float32Array {
  const w = (2 * Math.PI * clamp(hz, 10, sr * 0.45)) / sr, cos = Math.cos(w), alpha = Math.sin(w) / (2 * Math.max(0.1, q));
  const [b0, b1, b2] = kind === 'lp' ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : kind === 'hp' ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2] : [alpha, 0, -alpha];
  const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    x[i] = y;
  }
  return x;
}

/** Soft saturation that keeps unity peak; amount 0..1. */
export function saturate(x: Float32Array, amount: number): Float32Array {
  if (amount <= 0) return x;
  const k = 1 + amount * 12, norm = Math.tanh(k);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(k * x[i]) / norm;
  return x;
}

export function peakOf(x: Float32Array): number {
  let p = 0;
  for (const v of x) p = Math.max(p, Math.abs(v));
  return p;
}

export function scaleTo(x: Float32Array, peak: number): Float32Array {
  const p = peakOf(x);
  if (p > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / p;
  return x;
}

/** Short linear fades so no buffer starts or ends with a click. */
export function declick(x: Float32Array, sr: number, inSec = 0.0005, outSec = 0.004): Float32Array {
  const a = Math.min(x.length, Math.round(inSec * sr)), b = Math.min(x.length, Math.round(outSec * sr));
  for (let i = 0; i < a; i++) x[i] *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= i / b;
  return x;
}
