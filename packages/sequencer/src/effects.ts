/** Effect catalogue: parameters and ranges. The signal processing lives in the audio engine. */
import { newId, type Effect, type EffectType } from '../../project-model/src/index.ts';

export interface ParamSpec { key: string; label: string; min: number; max: number; def: number; step: number; unit?: string; options?: string[]; }
const p = (key: string, label: string, min: number, max: number, def: number, step: number, unit = ''): ParamSpec => ({ key, label, min, max, def, step, unit });
const choice = (key: string, label: string, options: string[], def = 0): ParamSpec => ({ key, label, min: 0, max: options.length - 1, def, step: 1, options });

export const EFFECTS: Record<EffectType, { name: string; mix: number; params: ParamSpec[] }> = {
  eq: { name: 'EQ', mix: 1, params: [p('lowCut', 'Low cut', 20, 1000, 20, 1, 'Hz'), p('lowGain', 'Low shelf', -18, 18, 0, 0.5, 'dB'), p('midFreq', 'Bell freq', 100, 8000, 1000, 10, 'Hz'), p('midGain', 'Bell gain', -18, 18, 0, 0.5, 'dB'), p('midQ', 'Bell Q', 0.2, 10, 1, 0.1), p('highGain', 'High shelf', -18, 18, 0, 0.5, 'dB'), p('highCut', 'High cut', 1000, 20000, 20000, 100, 'Hz')] },
  filter: { name: 'Filter', mix: 1, params: [choice('mode', 'Mode', ['Low-pass', 'High-pass', 'Band-pass']), p('cutoff', 'Cutoff', 30, 18000, 1200, 10, 'Hz'), p('resonance', 'Resonance', 0, 1, 0.2, 0.01)] },
  compressor: { name: 'Compressor', mix: 1, params: [p('threshold', 'Threshold', -60, 0, -18, 0.5, 'dB'), p('ratio', 'Ratio', 1, 20, 3, 0.5), p('attack', 'Attack', 0, 0.2, 0.01, 0.001, 's'), p('release', 'Release', 0.02, 1, 0.15, 0.01, 's'), p('makeup', 'Makeup', -12, 18, 0, 0.5, 'dB')] },
  saturator: { name: 'Saturator', mix: 1, params: [choice('mode', 'Mode', ['Soft', 'Overdrive', 'Hard clip']), p('drive', 'Drive', 0, 1, 0.3, 0.01), p('output', 'Output', -18, 6, 0, 0.5, 'dB')] },
  delay: { name: 'Delay', mix: 0.25, params: [p('beats', 'Time', 0.125, 4, 0.75, 0.125, 'beats'), p('feedback', 'Feedback', 0, 0.9, 0.35, 0.01), p('tone', 'Tone', 500, 18000, 4000, 100, 'Hz'), choice('pingpong', 'Stereo', ['Straight', 'Ping-pong'])] },
  reverb: { name: 'Reverb', mix: 0.2, params: [p('decay', 'Decay', 0.2, 8, 2, 0.1, 's'), p('tone', 'Tone', 500, 18000, 6000, 100, 'Hz')] },
};

export function createEffect(type: EffectType, params: Record<string, number> = {}, mix = EFFECTS[type].mix): Effect {
  return { id: newId(), type, bypass: false, mix, params: { ...Object.fromEntries(EFFECTS[type].params.map((x) => [x.key, x.def])), ...params } };
}

export const EFFECT_PRESETS: { name: string; make: () => Effect }[] = [
  { name: 'Kick punch EQ', make: () => createEffect('eq', { lowCut: 28, lowGain: 2, midFreq: 320, midGain: -3, midQ: 1.2 }) },
  { name: 'Rumble low-pass', make: () => createEffect('filter', { cutoff: 160, resonance: 0.15 }) },
  { name: 'Glue compression', make: () => createEffect('compressor', { threshold: -16, ratio: 2, attack: 0.03, release: 0.2 }) },
  { name: 'Warehouse reverb', make: () => createEffect('reverb', { decay: 3.2, tone: 3500 }, 0.18) },
  { name: 'Dotted-eighth echo', make: () => createEffect('delay', { beats: 0.75, feedback: 0.45, tone: 3000, pingpong: 1 }, 0.25) },
  { name: 'Acid overdrive', make: () => createEffect('saturator', { mode: 1, drive: 0.55, output: -3 }) },
];
