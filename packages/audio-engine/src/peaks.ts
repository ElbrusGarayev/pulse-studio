export const PEAK_BLOCK = 256;
export interface PeakLevel { block: number; data: Float32Array; /* interleaved min,max */ }

/** Min/max pyramid of all channels, so drawing cost does not depend on file length. */
export function buildPeaks(channels: Float32Array[]): PeakLevel[] {
  const frames = channels[0]?.length ?? 0;
  const count = Math.ceil(frames / PEAK_BLOCK);
  const base = new Float32Array(count * 2);
  for (let b = 0; b < count; b++) {
    let lo = 0, hi = 0;
    const end = Math.min(frames, (b + 1) * PEAK_BLOCK);
    for (const ch of channels) for (let i = b * PEAK_BLOCK; i < end; i++) { const x = ch[i]; if (x < lo) lo = x; if (x > hi) hi = x; }
    base[b * 2] = lo;
    base[b * 2 + 1] = hi;
  }
  const levels: PeakLevel[] = [{ block: PEAK_BLOCK, data: base }];
  while (levels.at(-1)!.data.length > 2048) {
    const prev = levels.at(-1)!;
    const n = Math.ceil(prev.data.length / 16);
    const data = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      let lo = 0, hi = 0;
      for (let k = i * 8; k < Math.min(prev.data.length / 2, i * 8 + 8); k++) { lo = Math.min(lo, prev.data[k * 2]); hi = Math.max(hi, prev.data[k * 2 + 1]); }
      data[i * 2] = lo;
      data[i * 2 + 1] = hi;
    }
    levels.push({ block: prev.block * 8, data });
  }
  return levels;
}
