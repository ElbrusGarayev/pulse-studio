export const SCHEMA_VERSION = 2;

export interface Asset {
  id: string;
  /** File name inside the project's audio/ folder. Never an absolute path. */
  file: string;
  name: string;
  duration: number;
  sampleRate: number;
  channels: number;
}

/** Plays either a stretch of an audio asset or a looping pattern (exactly one of the two ids). */
export interface Clip {
  id: string;
  assetId?: string;
  patternId?: string;
  name: string;
  /** Timeline position, seconds. */
  start: number;
  /** Audio: position in the source. Pattern: phase into the pattern. Seconds. */
  offset: number;
  duration: number;
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
}

export interface Step {
  /** Velocity 0..1; 1 is an accent. */
  v: number;
  /** Probability 0..1. */
  p: number;
  /** Microtiming as a fraction of a step, -0.5..0.5. */
  m: number;
  /** Ratchet: hits inside the step, 1..4. */
  r: number;
  flam: boolean;
}

export interface DrumLane { steps: (Step | null)[]; /** Lane length in steps; differs from the pattern for polyrhythm. */ length: number; }
export interface Note { id: string; start: number; length: number; pitch: number; velocity: number; slide: boolean; }

interface PatternBase { id: string; name: string; }
export interface DrumPattern extends PatternBase {
  type: 'drum';
  /** Sixteenth-note steps. */
  length: number;
  swing: number;
  lanes: Record<string, DrumLane>;
}
export interface NotePattern extends PatternBase {
  type: 'notes';
  /** Quarter-note beats. */
  length: number;
  notes: Note[];
}
export type Pattern = DrumPattern | NotePattern;

export const DRUM_VOICES = ['kick', 'clap', 'snare', 'chat', 'ohat', 'ride', 'tom', 'shaker', 'perc', 'fx'] as const;
export type DrumVoice = (typeof DRUM_VOICES)[number];

export interface DrumChannel {
  id: string;
  name: string;
  voice: DrumVoice;
  /** A project asset that replaces the synthesized voice. */
  sampleAssetId: string | null;
  volumeDb: number;
  pan: number;
  /** Semitones. */
  pitch: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  filter: 'off' | 'lp' | 'hp';
  cutoff: number;
  drive: number;
  reverse: boolean;
  mute: boolean;
  solo: boolean;
  /** Synthesis controls, all 0..1: tone, length, punch, click, sub. */
  tone: number;
  body: number;
  punch: number;
  click: number;
  sub: number;
}

export type Wave = 'sine' | 'saw' | 'square' | 'triangle';
export interface SynthParams {
  engine: 'analog' | 'acid' | 'bass' | 'atmos';
  preset: string;
  wave1: Wave;
  wave2: Wave;
  semi2: number;
  mix: number;
  noise: number;
  sub: number;
  unison: number;
  detune: number;
  width: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  filter: 'lp' | 'hp' | 'bp';
  cutoff: number;
  resonance: number;
  envAmount: number;
  envDecay: number;
  lfoRate: number;
  lfoDepth: number;
  glide: number;
  mono: boolean;
  drive: number;
  accent: number;
  level: number;
}

export type EffectType = 'eq' | 'filter' | 'compressor' | 'saturator' | 'delay' | 'reverb';
export interface Effect { id: string; type: EffectType; bypass: boolean; mix: number; params: Record<string, number>; }

export type TrackKind = 'audio' | 'drum' | 'synth';
export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  color: string;
  volumeDb: number;
  /** -1 (left) .. 1 (right) */
  pan: number;
  mute: boolean;
  solo: boolean;
  height: number;
  clips: Clip[];
  effects: Effect[];
  /** Drum tracks only. */
  channels?: DrumChannel[];
  /** Synth tracks only. */
  synth?: SynthParams;
}

export interface Marker { id: string; time: number; name: string; }
export interface Loop { enabled: boolean; start: number; end: number; }
export interface ExportRecord { at: string; file: string; format: string; sampleRate: number; duration: number; }

export interface Project {
  schemaVersion: number;
  id: string;
  name: string;
  artist: string;
  bpm: number;
  key: string;
  timeSignature: { num: number; den: number };
  sampleRate: number;
  masterVolumeDb: number;
  masterEffects: Effect[];
  assets: Asset[];
  patterns: Pattern[];
  tracks: Track[];
  markers: Marker[];
  loop: Loop;
  exports: ExportRecord[];
}
