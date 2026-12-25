/** Seeded rhythm presets and pattern generators. All output is ordinary editable data. */
import { newId, type DrumChannel, type DrumLane, type DrumPattern, type DrumVoice, type Note, type Step } from '../../project-model/src/index.ts';
import { rng } from '../../instruments/src/index.ts';
import { degree, note } from './theory.ts';

export const step = (v = 0.8, patch: Partial<Step> = {}): Step => ({ v, p: 1, m: 0, r: 1, flam: false, ...patch });

/** x hit, X accent, o soft, ? half-probability, r ratchet, . rest. */
export function parseLane(text: string): DrumLane {
  const steps = [...text.replace(/[ |]/g, '')].map((ch) =>
    ch === 'x' ? step() : ch === 'X' ? step(1) : ch === 'o' ? step(0.45) : ch === '?' ? step(0.6, { p: 0.5 }) : ch === 'r' ? step(0.7, { r: 2 }) : null);
  return { steps, length: steps.length };
}

export type Rhythm = Partial<Record<DrumVoice, string>>;
export interface RhythmPreset { name: string; swing: number; lanes: Rhythm; }

export const RHYTHM_PRESETS: RhythmPreset[] = [
  { name: 'Classic Techno', swing: 0, lanes: { kick: 'x...x...x...x...', clap: '....x.......x...', chat: 'oo.ooo.ooo.ooo.o', ohat: '..x...x...x...x.' } },
  { name: 'Driving Techno', swing: 0.06, lanes: { kick: 'X...X...X...X...', clap: '....x.......x...', chat: 'ooxoooxoooxoooxo', ohat: '..x...x...x...x.', perc: '...o..o....o..o.' } },
  { name: 'Peak-Time Techno', swing: 0.04, lanes: { kick: 'X...X...X...X...', clap: '....X.......X...', chat: 'xoxoxoxoxoxoxoxr', ohat: '..x...x...x...x.', ride: '..o...o...o...o.', perc: '.........o..o...' } },
  { name: 'Hypnotic Techno', swing: 0.1, lanes: { kick: 'x...x...x...x...', chat: '..o...o...o...o.', shaker: 'o.oxo.oxo.oxo.ox', perc: 'x..x..x..x..', tom: '..........o.....' } },
  { name: 'Acid Techno', swing: 0.08, lanes: { kick: 'X...X...X...X...', clap: '....x.......x...', chat: 'xox?xox?xox?xox?', ohat: '..x...x...x...x.' } },
  { name: 'Hard Techno', swing: 0, lanes: { kick: 'X...X...X...X..r', snare: '....x.......x...', ohat: '..X...X...X...X.', ride: 'o.o.o.o.o.o.o.o.' } },
  { name: 'Melodic Techno', swing: 0.05, lanes: { kick: 'x...x...x...x...', clap: '....x.......x...', chat: '..o...o...o...o?', shaker: 'oooooooooooooooo' } },
  { name: 'Progressive House', swing: 0.12, lanes: { kick: 'x...x...x...x...', clap: '....x.......x...', ohat: '..x...x...x...x.', shaker: '.oxo.oxo.oxo.oxo' } },
  { name: 'Industrial Techno', swing: 0, lanes: { kick: 'X..oX...X..oX.o.', snare: '....X.......X..o', perc: '.x..x.x..x..x.x.', tom: '......x.......x.', chat: 'oxoooxoooxoooxoo' } },
];

export function rhythmPattern(channels: DrumChannel[], name: string, lanes: Rhythm, swing = 0, length = 16): DrumPattern {
  const out: DrumPattern = { id: newId(), type: 'drum', name, length, swing, lanes: {} };
  for (const c of channels) {
    const text = lanes[c.voice];
    if (text) out.lanes[c.id] = parseLane(text);
  }
  return out;
}

export interface GrooveSettings { energy: number; complexity: number; seed: number; }
/** Four-on-the-floor based variation; energy and complexity are 0..1. */
export function generateGroove(channels: DrumChannel[], s: GrooveSettings): Record<string, DrumLane> {
  const r = rng(s.seed);
  const lane = (fn: (i: number) => Step | null): DrumLane => ({ length: 16, steps: Array.from({ length: 16 }, (_, i) => fn(i)) });
  const out: Record<string, DrumLane> = {};
  for (const c of channels) {
    const made =
      c.voice === 'kick' ? lane((i) => (i % 4 === 0 ? step(1) : r() < s.complexity * 0.06 && i % 4 === 3 ? step(0.5) : null))
      : c.voice === 'clap' ? lane((i) => (i === 4 || i === 12 ? step(0.8 + s.energy * 0.2) : null))
      : c.voice === 'ohat' ? lane((i) => (i % 4 === 2 && r() < 0.4 + s.energy ? step(0.7) : null))
      : c.voice === 'chat' ? lane((i) => (i % 4 !== 2 && r() < 0.25 + s.energy * 0.65 ? step(i % 2 ? 0.45 : 0.65, r() < s.complexity * 0.12 ? { r: 2 } : {}) : null))
      : c.voice === 'perc' ? lane((i) => (i % 4 !== 0 && r() < s.complexity * 0.28 ? step(0.4 + r() * 0.4, { p: r() < s.complexity * 0.4 ? 0.6 : 1 }) : null))
      : c.voice === 'shaker' && s.energy > 0.5 ? lane((i) => step(i % 4 === 2 ? 0.7 : 0.35))
      : null;
    if (made?.steps.some(Boolean)) out[c.id] = made;
  }
  return out;
}

export interface LineSettings {
  /** Root note the line is built on. */
  base: number;
  scale: string;
  /** Beats. */
  length: number;
  density: number;
  accent: number;
  slide: number;
  randomness: number;
  seed: number;
}

export function generateAcid(s: LineSettings): Note[] {
  const r = rng(s.seed);
  const degrees = [0, 0, 0, 7, 4, 2, 6, 3];
  const notes: Note[] = [];
  for (let i = 0; i < s.length * 4; i++) {
    if (i !== 0 && r() > s.density) continue;
    let d = r() < s.randomness ? Math.floor(r() * 9) : degrees[Math.floor(r() * degrees.length)];
    if (i === 0) d = 0;
    const octave = r() < s.randomness * 0.3 ? 12 : 0;
    notes.push(note(i / 4, 0.18, degree(s.base, s.scale, d) + octave, r() < s.accent ? 1 : 0.7, i > 0 && r() < s.slide));
  }
  return notes;
}

/** Off-beat rolling bass that leaves the kick on every beat free. */
export function generateBass(s: LineSettings): Note[] {
  const r = rng(s.seed);
  const notes: Note[] = [];
  for (let beat = 0; beat < s.length; beat++) {
    for (const k of [1, 2, 3]) {
      if (r() > 0.35 + s.density * 0.65) continue;
      const d = beat % 4 === 3 && r() < s.randomness ? [4, 6, 2][Math.floor(r() * 3)] : 0;
      notes.push(note(beat + k / 4, 0.22, degree(s.base, s.scale, d), k === 2 ? 0.85 : 0.65));
    }
  }
  return notes;
}

export function generateMelody(s: LineSettings): Note[] {
  const r = rng(s.seed);
  const notes: Note[] = [];
  let d = [0, 2, 4][Math.floor(r() * 3)];
  for (let t = 0; t < s.length; ) {
    const len = [0.5, 0.75, 1, 1.5][Math.floor(r() * 4)];
    if (r() < 0.3 + s.density * 0.7) notes.push(note(t, Math.min(len, s.length - t) * 0.92, degree(s.base, s.scale, d), 0.6 + r() * 0.3));
    d = Math.max(-3, Math.min(9, d + (r() < s.randomness ? Math.floor(r() * 7) - 3 : Math.floor(r() * 3) - 1)));
    t += len;
  }
  return notes;
}
