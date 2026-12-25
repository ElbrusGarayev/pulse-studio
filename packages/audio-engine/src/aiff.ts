/** AIFF / AIFF-C PCM reader (Chromium cannot decode it). */
export interface Pcm { sampleRate: number; channels: Float32Array[]; }

export const isAiff = (b: ArrayBuffer) => {
  if (b.byteLength < 12) return false;
  const s = String.fromCharCode(...new Uint8Array(b, 0, 12));
  return s.startsWith('FORM') && (s.endsWith('AIFF') || s.endsWith('AIFC'));
};

export function decodeAiff(buffer: ArrayBuffer): Pcm {
  const v = new DataView(buffer);
  const id = (at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  if (!isAiff(buffer)) throw new Error('Not an AIFF file');
  let channels = 0, frames = 0, bits = 0, sampleRate = 0, compression = 'NONE', data = -1;
  for (let at = 12; at + 8 <= buffer.byteLength; ) {
    const chunk = id(at), size = v.getUint32(at + 4);
    if (chunk === 'COMM') {
      channels = v.getInt16(at + 8);
      frames = v.getUint32(at + 10);
      bits = v.getInt16(at + 14);
      // 80-bit extended float
      const exp = v.getUint16(at + 16) & 0x7fff;
      sampleRate = v.getUint32(at + 18) * 2 ** (exp - 16383 - 31) + v.getUint32(at + 22) * 2 ** (exp - 16383 - 63);
      if (size >= 22) compression = id(at + 26);
    } else if (chunk === 'SSND') data = at + 16 + v.getUint32(at + 8);
    at += 8 + size + (size & 1);
  }
  const float = compression === 'fl32' || compression === 'FL32';
  const little = compression === 'sowt';
  if (!float && !little && compression !== 'NONE') throw new Error(`Unsupported AIFF compression: ${compression}`);
  const width = Math.ceil(bits / 8);
  if (data < 0 || !channels || !sampleRate || width < 1 || width > 4) throw new Error('Damaged AIFF file');
  if (data + frames * channels * width > buffer.byteLength) throw new Error('Truncated AIFF file');
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  let at = data;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++, at += width) {
      if (float) { out[c][i] = v.getFloat32(at); continue; }
      let x = 0;
      for (let k = 0; k < width; k++) x = (x << 8) | v.getUint8(at + (little ? width - 1 - k : k));
      out[c][i] = (x << (32 - width * 8)) / 2147483648;
    }
  }
  return { sampleRate, channels: out };
}
