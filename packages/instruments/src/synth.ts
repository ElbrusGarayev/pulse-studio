/** Subtractive synthesizer. One note is rendered to a buffer, identically for playback and export. */
import type { SynthParams, Wave } from '../../project-model/src/index.ts';
import { clamp, declick, midiHz, rng, saturate, type Stereo } from './dsp.ts';

export interface NoteSpec {
  pitch: number;
  /** Held time, seconds; the release follows. */
  length: number;
  velocity: number;
  /** Previous pitch, when the note slides or glides from it. */
  from: number | null;
}

const blep = (p: number, dt: number) => {
  if (p < dt) { const x = p / dt; return x + x - x * x - 1; }
  if (p > 1 - dt) { const x = (p - 1) / dt; return x * x + x + x + 1; }
  return 0;
};

function osc(wave: Wave, p: number, dt: number): number {
  switch (wave) {
    case 'sine': return Math.sin(2 * Math.PI * p);
    case 'saw': return 2 * p - 1 - blep(p, dt);
    case 'square': return (p < 0.5 ? 1 : -1) + blep(p, dt) - blep((p + 0.5) % 1, dt);
    case 'triangle': return 1 - 4 * Math.abs(p - 0.5);
  }
}

export const SEMITONE_SLIDE = 0.06;

export function renderNote(s: SynthParams, n: NoteSpec, sr: number): Stereo {
  const release = clamp(s.release, 0.003, 8);
  const hold = Math.max(0.005, n.length);
  const total = Math.ceil((hold + release) * sr);
  const L = new Float32Array(total), R = new Float32Array(total);
  const voices = Math.round(clamp(s.unison, 1, 7));
  const random = rng((n.pitch * 7919 + voices) >>> 0);
  const noise = rng((n.pitch * 104729 + 17) >>> 0);
  const accent = n.velocity >= 0.95 ? s.accent : 0;
  const glide = n.from === null ? 0 : Math.max(0.001, s.glide || SEMITONE_SLIDE);
  const f1 = midiHz(n.pitch), f0 = n.from === null ? f1 : midiHz(n.from);

  const unit = Array.from({ length: voices }, (_, i) => {
    const spread = voices === 1 ? 0 : (i / (voices - 1)) * 2 - 1;
    const pan = spread * s.width;
    return {
      detune: 2 ** ((spread * s.detune) / 1200),
      a: voices === 1 ? 0 : random(), b: voices === 1 ? 0 : random(),
      gl: Math.cos(((pan + 1) * Math.PI) / 4), gr: Math.sin(((pan + 1) * Math.PI) / 4),
    };
  });
  const norm = 1 / Math.sqrt(voices);
  const ratio2 = 2 ** (s.semi2 / 12);
  let sub = 0;
  // Filter state per channel: 4 poles for the acid ladder, 2 integrators for the state-variable filter.
  const state = [new Float64Array(4), new Float64Array(4)];
  const acid = s.engine === 'acid';
  const reso = clamp(s.resonance + accent * 0.12, 0, 0.98);
  const envDecay = Math.max(0.01, accent ? s.envDecay * 0.6 : s.envDecay);
  let g = 0, gain = 1;

  for (let i = 0; i < total; i++) {
    const t = i / sr;
    const freq = glide && t < glide * 4 ? f1 * (f0 / f1) ** Math.exp(-t / glide) : f1;
    let l = 0, r = 0;
    for (const u of unit) {
      const dt1 = Math.min(0.45, (freq * u.detune) / sr), dt2 = Math.min(0.45, dt1 * ratio2);
      const v = osc(s.wave1, u.a, dt1) * (1 - s.mix) + (s.mix > 0 ? osc(s.wave2, u.b, dt2) * s.mix : 0);
      u.a += dt1; if (u.a >= 1) u.a -= 1;
      u.b += dt2; if (u.b >= 1) u.b -= 1;
      l += v * u.gl; r += v * u.gr;
    }
    l *= norm * Math.SQRT2; r *= norm * Math.SQRT2;
    const extra = (s.noise > 0 ? (noise() * 2 - 1) * s.noise : 0);
    l += extra; r += extra;

    // Coefficients every 16 samples are smooth enough and much cheaper.
    if ((i & 15) === 0) {
      const env = Math.exp((-3 * t) / envDecay) * (accent ? 1 + accent * 0.8 : 1);
      const lfo = s.lfoDepth ? Math.sin(2 * Math.PI * s.lfoRate * t) * s.lfoDepth : 0;
      const hz = clamp(s.cutoff * 2 ** (s.envAmount * env + lfo), 20, Math.min(18000, sr * 0.42));
      g = acid ? 1 - Math.exp((-2 * Math.PI * hz) / sr) : Math.tan((Math.PI * hz) / sr);
      gain = 1;
    }
    if (acid) {
      const k = reso * 4.2;
      for (let c = 0; c < 2; c++) {
        const z = state[c];
        const input = Math.tanh((c === 0 ? l : r) * (1 + reso) - k * z[3]);
        z[0] += g * (input - z[0]); z[1] += g * (z[0] - z[1]); z[2] += g * (z[1] - z[2]); z[3] += g * (z[2] - z[3]);
        if (c === 0) l = z[3] * 1.6; else r = z[3] * 1.6;
      }
    } else {
      const q = 0.6 + reso * reso * 14, kk = 1 / q, a1 = 1 / (1 + g * (g + kk)), a2 = g * a1, a3 = g * a2;
      for (let c = 0; c < 2; c++) {
        const z = state[c];
        const v0 = c === 0 ? l : r;
        const v3 = v0 - z[1];
        const v1 = a1 * z[0] + a2 * v3;
        const v2 = z[1] + a2 * z[0] + a3 * v3;
        z[0] = 2 * v1 - z[0];
        z[1] = 2 * v2 - z[1];
        const out = s.filter === 'lp' ? v2 : s.filter === 'bp' ? v1 : v0 - kk * v1 - v2;
        if (c === 0) l = out; else r = out;
      }
    }

    // The sub oscillator bypasses the filter and stays mono, for a controlled low end.
    if (s.sub > 0) {
      const x = Math.sin(2 * Math.PI * sub) * s.sub;
      sub += freq / 2 / sr; if (sub >= 1) sub -= 1;
      l += x; r += x;
    }

    let amp: number;
    const attack = Math.max(0.001, s.attack), decay = Math.max(0.005, s.decay);
    const level = (at: number) => (at < attack ? at / attack : s.sustain + (1 - s.sustain) * Math.exp((-4.6 * (at - attack)) / decay));
    amp = t < hold ? level(t) : level(hold) * Math.max(0, 1 - (t - hold) / release) ** 2;
    amp *= gain * (0.35 + 0.65 * n.velocity) * (1 + accent * 0.5);
    L[i] = l * amp;
    R[i] = r * amp;
  }
  const out = s.level * 0.5;
  for (const ch of [L, R]) {
    saturate(ch, s.drive);
    for (let i = 0; i < ch.length; i++) ch[i] *= out;
    declick(ch, sr, 0.001, 0.003);
  }
  return [L, R];
}
