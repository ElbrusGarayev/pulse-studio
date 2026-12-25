/** Synthetic test signals and an independent WAV reader (deliberately not the app's own code). */
export interface Wav { sampleRate: number; bits: number; format: number; channels: Float64Array[]; }

export function writeTestWav(channels: Float32Array[] | Float64Array[], sampleRate: number): Buffer {
  const n = channels.length, frames = channels[0].length;
  const b = Buffer.alloc(44 + frames * n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(n, 22); b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * n * 2, 28);
  b.writeUInt16LE(n * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(frames * n * 2, 40);
  let at = 44;
  for (let i = 0; i < frames; i++) for (let c = 0; c < n; c++, at += 2) b.writeInt16LE(Math.round(channels[c][i] * 32768), at);
  return b;
}

export function readWav(b: Buffer): Wav {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a wav');
  let at = 12, format = 0, n = 0, sampleRate = 0, bits = 0;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4), size = b.readUInt32LE(at + 4), body = at + 8;
    if (id === 'fmt ') { format = b.readUInt16LE(body); n = b.readUInt16LE(body + 2); sampleRate = b.readUInt32LE(body + 4); bits = b.readUInt16LE(body + 14); }
    if (id === 'data') {
      const width = bits / 8, frames = size / width / n;
      const channels = Array.from({ length: n }, () => new Float64Array(frames));
      let p = body;
      for (let i = 0; i < frames; i++) for (let c = 0; c < n; c++, p += width) {
        channels[c][i] = bits === 16 ? b.readInt16LE(p) / 32768 : bits === 24 ? b.readIntLE(p, 3) / 8388608 : b.readFloatLE(p);
      }
      return { sampleRate, bits, format, channels };
    }
    at = body + size + (size & 1);
  }
  throw new Error('no data chunk');
}

/**
 * A stereo signal whose content identifies its own position: every second has its own pitch,
 * values are exact 16-bit steps, so edits can be verified sample by sample.
 */
export function positionSignal(seconds: number, sampleRate = 48000, base = 110, level = 0.3): Float64Array[] {
  const frames = Math.round(seconds * sampleRate);
  return [0, 1].map((c) => {
    const out = new Float64Array(frames);
    for (let i = 0; i < frames; i++) {
      const s = Math.floor(i / sampleRate);
      const f = base + (s % 97) * 13 + c * 7;
      out[i] = Math.round(Math.sin((2 * Math.PI * f * i) / sampleRate) * level * 32768) / 32768;
    }
    return out;
  });
}

export function maxDifference(a: ArrayLike<number>, b: ArrayLike<number>, from = 0, to = Math.min(a.length, b.length)): number {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}
