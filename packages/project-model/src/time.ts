import type { Project } from './types.ts';

export type Grid = 'off' | '1' | '1/2' | '1/4' | '1/8' | '1/16' | '1/32' | '1/4T' | '1/8T' | '1/16T';
export const GRIDS: Grid[] = ['off', '1', '1/2', '1/4', '1/8', '1/16', '1/32', '1/4T', '1/8T', '1/16T'];

type Meter = Pick<Project, 'bpm' | 'timeSignature'>;

/** BPM counts quarter notes. */
export const quarterSeconds = (p: Meter) => 60 / p.bpm;
export const beatSeconds = (p: Meter) => quarterSeconds(p) * (4 / p.timeSignature.den);
export const barSeconds = (p: Meter) => beatSeconds(p) * p.timeSignature.num;

/** Grid step in seconds, 0 for free movement. "1" is one bar; other values are note lengths. */
export function gridSeconds(p: Meter, grid: Grid): number {
  if (grid === 'off') return 0;
  if (grid === '1') return barSeconds(p);
  const triplet = grid.endsWith('T');
  const den = Number(grid.replace('T', '').split('/')[1]);
  const note = (quarterSeconds(p) * 4) / den;
  return triplet ? (note * 2) / 3 : note;
}

export function snapTime(p: Meter, grid: Grid, t: number): number {
  const step = gridSeconds(p, grid);
  return Math.max(0, step ? Math.round(t / step) * step : t);
}

/** 1-based bar.beat.sixteenth */
export function formatBars(p: Meter, t: number): string {
  const sixteenth = quarterSeconds(p) / 4;
  const perBeat = 16 / p.timeSignature.den;
  const perBar = perBeat * p.timeSignature.num;
  const n = Math.floor(t / sixteenth + 1e-6);
  return `${Math.floor(n / perBar) + 1}.${Math.floor((n % perBar) / perBeat) + 1}.${Math.floor(n % perBeat) + 1}`;
}

export function formatClock(t: number): string {
  const ms = Math.round(Math.max(0, t) * 1000);
  const m = Math.floor(ms / 60000);
  const s = Math.floor(ms / 1000) % 60;
  return `${m}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

/** Times are kept on sample boundaries so that splits play back bit-exactly. */
export const toSample = (t: number, sampleRate: number) => Math.round(t * sampleRate) / sampleRate;

export function projectEnd(p: Pick<Project, 'tracks'>): number {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

/** Pattern length in seconds at the project tempo. */
export const patternSeconds = (p: Pick<Project, 'bpm'>, x: { type: 'drum' | 'notes'; length: number }) => (x.type === 'drum' ? x.length / 4 : x.length) * (60 / p.bpm);
