import type { SynthParams } from '../../project-model/src/index.ts';

const base: SynthParams = {
  engine: 'analog', preset: 'Init', wave1: 'saw', wave2: 'square', semi2: 0, mix: 0, noise: 0, sub: 0, unison: 1, detune: 12, width: 0.6,
  attack: 0.005, decay: 0.2, sustain: 0.7, release: 0.12, filter: 'lp', cutoff: 2000, resonance: 0.2, envAmount: 1, envDecay: 0.2,
  lfoRate: 0.2, lfoDepth: 0, glide: 0, mono: false, drive: 0, accent: 0, level: 0.8,
};
const preset = (engine: SynthParams['engine'], name: string, p: Partial<SynthParams>): SynthParams => ({ ...base, engine, preset: name, ...p });

export const SYNTH_PRESETS: SynthParams[] = [
  preset('analog', 'Init', {}),
  preset('analog', 'Hypnotic Pluck', { wave1: 'saw', wave2: 'square', mix: 0.4, semi2: 12, decay: 0.18, sustain: 0, release: 0.18, cutoff: 900, resonance: 0.35, envAmount: 2.2, envDecay: 0.14 }),
  preset('analog', 'Wide Lead', { unison: 5, detune: 18, width: 0.9, attack: 0.012, sustain: 0.75, release: 0.3, cutoff: 3200, envAmount: 1, level: 0.65 }),
  preset('analog', 'Rave Stab', { unison: 5, detune: 24, wave2: 'saw', semi2: 7, mix: 0.45, decay: 0.22, sustain: 0.1, release: 0.15, cutoff: 2400, envAmount: 1.6, drive: 0.15, level: 0.7 }),
  preset('analog', 'Glass Keys', { wave1: 'triangle', wave2: 'sine', semi2: 12, mix: 0.35, decay: 0.9, sustain: 0.2, release: 0.6, cutoff: 5000, envAmount: 0.3 }),
  preset('acid', 'Acid Classic', { wave1: 'saw', mono: true, cutoff: 320, resonance: 0.82, envAmount: 3.2, envDecay: 0.16, decay: 0.25, sustain: 0.55, release: 0.04, glide: 0.06, accent: 0.7, drive: 0.35, level: 0.55 }),
  preset('acid', 'Acid Square', { wave1: 'square', mono: true, cutoff: 260, resonance: 0.86, envAmount: 2.8, envDecay: 0.22, sustain: 0.45, release: 0.05, glide: 0.07, accent: 0.6, drive: 0.5, level: 0.5 }),
  preset('bass', 'Rolling Bass', { wave1: 'saw', mono: true, sub: 0.7, cutoff: 240, resonance: 0.25, envAmount: 2, envDecay: 0.09, decay: 0.12, sustain: 0.55, release: 0.03, drive: 0.2, level: 0.75 }),
  preset('bass', 'Sub Bass', { wave1: 'sine', mono: true, sub: 0.5, cutoff: 800, envAmount: 0, sustain: 0.9, release: 0.06 }),
  preset('bass', 'Rumble Bass', { wave1: 'sine', noise: 0.12, mono: true, sub: 0.6, cutoff: 130, envAmount: 0.8, envDecay: 0.3, decay: 0.3, sustain: 0.4, release: 0.2, drive: 0.55, level: 0.6 }),
  preset('bass', 'Distorted Bass', { wave1: 'saw', wave2: 'square', semi2: -12, mix: 0.4, mono: true, sub: 0.4, cutoff: 500, resonance: 0.3, envAmount: 2.4, envDecay: 0.1, drive: 0.75, sustain: 0.6, release: 0.04, level: 0.55 }),
  preset('atmos', 'Dark Pad', { unison: 6, detune: 16, width: 1, wave2: 'square', semi2: -12, mix: 0.3, attack: 1.2, decay: 2, sustain: 0.8, release: 2.5, cutoff: 700, envAmount: 0.6, envDecay: 3, lfoRate: 0.09, lfoDepth: 0.5, level: 0.5 }),
  preset('atmos', 'Cosmic Texture', { unison: 7, detune: 30, width: 1, wave1: 'triangle', wave2: 'saw', semi2: 19, mix: 0.25, noise: 0.05, attack: 2, sustain: 0.85, release: 3.5, filter: 'bp', cutoff: 1400, resonance: 0.3, lfoRate: 0.13, lfoDepth: 1.1, level: 0.6 }),
  preset('atmos', 'Deep Drone', { unison: 4, detune: 9, width: 0.8, wave2: 'saw', semi2: 7, mix: 0.45, sub: 0.3, attack: 3, sustain: 0.9, release: 4, cutoff: 380, resonance: 0.35, lfoRate: 0.05, lfoDepth: 0.8, envAmount: 0, level: 0.45 }),
];

export const synthPreset = (name: string): SynthParams => {
  const p = SYNTH_PRESETS.find((x) => x.preset === name);
  if (!p) throw new Error(`Unknown synth preset: ${name}`);
  return { ...p };
};
