/**
 * PCM WAV reader. Chromium scales positive integer samples by 1/32767 and negative ones by
 * 1/32768; reading them symmetrically keeps an import/export round trip bit-exact.
 */
import type { Pcm } from './aiff.ts';

/** Returns null for anything that is not plain PCM or float WAV (the browser decodes those). */
export function decodeWav(buffer: ArrayBuffer): Pcm | null {
  if (buffer.byteLength < 44) return null;
  const v = new DataView(buffer);
  const id = (at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  if (id(0) !== 'RIFF' || id(8) !== 'WAVE') return null;
  let format = 0, channels = 0, sampleRate = 0, bits = 0, data = -1, size = 0;
  for (let at = 12; at + 8 <= buffer.byteLength; ) {
    const chunk = id(at), length = v.getUint32(at + 4, true);
    if (chunk === 'fmt ' && length >= 16) {
      format = v.getUint16(at + 8, true);
      channels = v.getUint16(at + 10, true);
      sampleRate = v.getUint32(at + 12, true);
      bits = v.getUint16(at + 22, true);
      if (format === 0xfffe && length >= 40) format = v.getUint16(at + 32, true);
    } else if (chunk === 'data') {
      data = at + 8;
      size = Math.min(length, buffer.byteLength - data);
    }
    at += 8 + length + (length & 1);
  }
  const width = bits / 8;
  const isFloat = format === 3 && (width === 4 || width === 8);
  if (data < 0 || !channels || channels > 32 || !sampleRate || !(isFloat || (format === 1 && [1, 2, 3, 4].includes(width)))) return null;
  const frames = Math.floor(size / (width * channels));
  if (!frames) return null;
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  let at = data;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++, at += width) {
      out[c][i] = isFloat ? (width === 4 ? v.getFloat32(at, true) : v.getFloat64(at, true))
        : width === 2 ? v.getInt16(at, true) / 32768
        : width === 3 ? (v.getUint8(at) | (v.getUint8(at + 1) << 8) | (v.getInt8(at + 2) << 16)) / 8388608
        : width === 4 ? v.getInt32(at, true) / 2147483648
        : (v.getUint8(at) - 128) / 128;
    }
  }
  return { sampleRate, channels: out };
}
