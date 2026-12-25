export type BitDepth = 16 | 24 | 32;
export interface EncodeOptions {
  sampleRate: number;
  bitDepth: BitDepth;
  /** Scale so the sample peak sits at -0.3 dBFS. */
  normalize?: boolean;
  /** TPDF dither, integer formats only. */
  dither?: boolean;
  title?: string;
  artist?: string;
}
export interface EncodeResult { bytes: ArrayBuffer; peak: number; clippedSamples: number; frames: number; }

function infoChunk(title?: string, artist?: string): Uint8Array {
  const enc = new TextEncoder();
  const entries = ([['INAM', title], ['IART', artist], ['ISFT', 'PULSE Studio']] as const).filter(([, v]) => v);
  const parts = entries.map(([id, v]) => {
    const text = enc.encode(v! + '\0');
    const part = new Uint8Array(8 + text.length + (text.length & 1));
    part.set(enc.encode(id), 0);
    new DataView(part.buffer).setUint32(4, text.length, true);
    part.set(text, 8);
    return part;
  });
  const size = 4 + parts.reduce((n, x) => n + x.length, 0);
  const out = new Uint8Array(8 + size);
  out.set(enc.encode('LIST'), 0);
  new DataView(out.buffer).setUint32(4, size, true);
  out.set(enc.encode('INFO'), 8);
  let at = 12;
  for (const x of parts) { out.set(x, at); at += x.length; }
  return out;
}

export function encodeWav(channels: Float32Array[], o: EncodeOptions): EncodeResult {
  const n = channels.length, frames = channels[0].length, bytesPer = o.bitDepth / 8;
  let peak = 0;
  for (const ch of channels) for (let i = 0; i < frames; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  const scale = o.normalize && peak > 0 ? 10 ** (-0.3 / 20) / peak : 1;

  const float = o.bitDepth === 32;
  const dataSize = frames * n * bytesPer;
  const info = infoChunk(o.title, o.artist);
  const factSize = float ? 12 : 0;
  const total = 12 + 24 + factSize + 8 + dataSize + (dataSize & 1) + info.length;
  if (total > 0xffffffff) throw new Error('Export is larger than the 4 GB WAV limit.');
  const bytes = new ArrayBuffer(total);
  const v = new DataView(bytes);
  let at = 0;
  const tag = (s: string) => { for (let i = 0; i < 4; i++) v.setUint8(at++, s.charCodeAt(i)); };
  const u32 = (x: number) => { v.setUint32(at, x, true); at += 4; };
  const u16 = (x: number) => { v.setUint16(at, x, true); at += 2; };
  tag('RIFF'); u32(total - 8); tag('WAVE');
  tag('fmt '); u32(16); u16(float ? 3 : 1); u16(n); u32(o.sampleRate); u32(o.sampleRate * n * bytesPer); u16(n * bytesPer); u16(o.bitDepth);
  if (float) { tag('fact'); u32(4); u32(frames); }
  tag('data'); u32(dataSize);

  const full = o.bitDepth === 16 ? 32768 : 8388608;
  // Fixed-seed generator so that the same project exports to the same bytes.
  let seed = 0x9e3779b9;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  let clippedSamples = 0;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < n; c++) {
      const x = channels[c][i] * scale;
      if (float) { v.setFloat32(at, x, true); at += 4; continue; }
      if (x > 1 || x < -1) clippedSamples++;
      let q = x * full;
      // Digital silence and already-quantised material stay untouched.
      if (o.dither && q !== Math.round(q)) q += rand() - rand();
      q = Math.max(-full, Math.min(full - 1, Math.round(q)));
      if (o.bitDepth === 16) { v.setInt16(at, q, true); at += 2; }
      else { v.setUint8(at, q & 255); v.setUint8(at + 1, (q >> 8) & 255); v.setUint8(at + 2, (q >> 16) & 255); at += 3; }
    }
  }
  at += dataSize & 1;
  new Uint8Array(bytes).set(info, at);
  return { bytes, peak: peak * scale, clippedSamples, frames };
}
