import { newId, type Note, type Step } from '../../project-model/src/index.ts';
import { clamp, rng } from '../../instruments/src/index.ts';

export const SCALES: Record<string, number[]> = {
  Major: [0, 2, 4, 5, 7, 9, 11],
  'Natural Minor': [0, 2, 3, 5, 7, 8, 10],
  'Harmonic Minor': [0, 2, 3, 5, 7, 8, 11],
  'Melodic Minor': [0, 2, 3, 5, 7, 9, 11],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
  Phrygian: [0, 1, 3, 5, 7, 8, 10],
  'Phrygian Dominant': [0, 1, 4, 5, 7, 8, 10],
  Mixolydian: [0, 2, 4, 5, 7, 9, 10],
  Pentatonic: [0, 3, 5, 7, 10],
};
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (pitch: number) => `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;

export function parseKey(key: string): { root: number; scale: string } {
  const [name, mode] = key.split(' ');
  return { root: Math.max(0, NOTE_NAMES.indexOf(name)), scale: mode === 'major' ? 'Major' : 'Natural Minor' };
}

export const inScale = (pitch: number, root: number, scale: string) => SCALES[scale].includes((((pitch - root) % 12) + 12) % 12);

export function snapToScale(pitch: number, root: number, scale: string): number {
  for (let d = 0; d < 7; d++) {
    if (inScale(pitch - d, root, scale)) return pitch - d;
    if (inScale(pitch + d, root, scale)) return pitch + d;
  }
  return pitch;
}

/** Pitch of a scale degree (0 = root) counted from `base`, which should be a root note. */
export function degree(base: number, scale: string, d: number): number {
  const s = SCALES[scale];
  return base + 12 * Math.floor(d / s.length) + s[((d % s.length) + s.length) % s.length];
}

/** Diatonic chord (every other scale note) on the given pitch. */
export function chord(pitch: number, root: number, scale: string, size = 3): number[] {
  const inKey = snapToScale(pitch, root, scale);
  const rel = (((inKey - root) % 12) + 12) % 12;
  const base = inKey - rel;
  const d = SCALES[scale].indexOf(rel);
  return Array.from({ length: size }, (_, i) => degree(base, scale, d + i * 2));
}

export const note = (start: number, length: number, pitch: number, velocity = 0.8, slide = false): Note => ({ id: newId(), start, length, pitch, velocity, slide });

export const transpose = (notes: Note[], semitones: number) => notes.map((n) => ({ ...n, pitch: clamp(n.pitch + semitones, 0, 127) }));
export const quantize = (notes: Note[], grid: number, strength = 1) => notes.map((n) => ({ ...n, start: n.start + (Math.round(n.start / grid) * grid - n.start) * strength }));

export function humanizeNotes(notes: Note[], seed: number): Note[] {
  const r = rng(seed);
  return notes.map((n) => ({ ...n, start: Math.max(0, n.start + (r() - 0.5) * 0.04), velocity: clamp(n.velocity + (r() - 0.5) * 0.18, 0.05, 1) }));
}

export function humanizeSteps(steps: (Step | null)[], seed: number): (Step | null)[] {
  const r = rng(seed);
  return steps.map((s) => (s ? { ...s, v: clamp(s.v + (r() - 0.5) * 0.18, 0.05, 1), m: clamp(s.m + (r() - 0.5) * 0.08, -0.5, 0.5) } : null));
}

export type ArpMode = 'up' | 'down' | 'updown';
/** Replaces chords (notes starting together) with a run through their pitches. */
export function arpeggiate(notes: Note[], rate: number, mode: ArpMode): Note[] {
  const groups = new Map<string, Note[]>();
  for (const n of notes) {
    const k = n.start.toFixed(3);
    groups.set(k, [...(groups.get(k) ?? []), n]);
  }
  return [...groups.values()].flatMap((g) => {
    const up = g.map((n) => n.pitch).sort((a, b) => a - b);
    const order = mode === 'up' ? up : mode === 'down' ? [...up].reverse() : [...up, ...up.slice(1, -1).reverse()];
    const length = Math.max(...g.map((n) => n.length));
    // A chord shorter than its own arpeggio still plays every note.
    return Array.from({ length: Math.max(order.length, Math.round(length / rate)) }, (_, i) => note(g[0].start + i * rate, rate * 0.9, order[i % order.length], g[0].velocity));
  });
}
