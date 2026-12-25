/** Patterns outside a project: the built-in ones and those the user saves to reuse anywhere. */
import { DRUM_VOICES, newId, type DrumChannel, type DrumLane, type DrumVoice, type Note, type Pattern, type SynthParams, type Track } from '../../project-model/src/index.ts';
import { drumChannel } from '../../instruments/src/index.ts';
import { RHYTHM_PRESETS, parseLane } from './generators.ts';
import { TEMPLATES } from './templates.ts';
import { parseKey } from './theory.ts';

/** A drum channel without its id and project sample, which mean nothing in another project. */
export type KitChannel = Omit<DrumChannel, 'id' | 'sampleAssetId'>;

export type SavedPattern = { id: string; name: string } & (
  | { type: 'notes'; length: number; notes: Omit<Note, 'id'>[]; synth: SynthParams; /** Pitch class of the key it was made in. */ root: number }
  | { type: 'drum'; length: number; swing: number; lanes: { channel: KitChannel; lane: DrumLane }[] }
);

const kit = ({ id: _id, sampleAssetId: _sample, ...channel }: DrumChannel): KitChannel => channel;

export function toSaved(pattern: Pattern, track: Track, key: string, name: string): SavedPattern {
  const base = { id: newId(), name, length: pattern.length };
  if (pattern.type === 'notes') {
    if (!track.synth) throw new Error('A melody pattern needs a synth track.');
    return { ...base, type: 'notes', root: parseKey(key).root, synth: { ...track.synth }, notes: pattern.notes.map(({ id: _id, ...n }) => n) };
  }
  const lanes = (track.channels ?? [])
    .filter((c) => pattern.lanes[c.id]?.steps.some(Boolean))
    .map((c) => ({ channel: kit(c), lane: structuredClone(pattern.lanes[c.id]) }));
  return { ...base, type: 'drum', swing: pattern.swing, lanes };
}

/** Semitones from one key to another, the shorter way round. */
export const keyShift = (from: number, to: number) => ((((to - from) % 12) + 18) % 12) - 6;

/**
 * Turns a saved pattern into a project pattern. Drum lanes are matched to the kit by voice and
 * name, then by voice; channels the kit lacks are returned so the caller can add them.
 */
export function fromSaved(saved: SavedPattern, o: { key: string; channels?: DrumChannel[] }): { pattern: Pattern; added: DrumChannel[] } {
  const id = newId();
  if (saved.type === 'notes') {
    const by = keyShift(saved.root, parseKey(o.key).root);
    const notes = saved.notes.map((n) => ({ ...n, id: newId(), pitch: Math.min(127, Math.max(0, n.pitch + by)) }));
    return { pattern: { id, type: 'notes', name: saved.name, length: saved.length, notes }, added: [] };
  }
  const have = o.channels ?? [];
  const added: DrumChannel[] = [];
  const used = new Set<string>();
  const lanes: Record<string, DrumLane> = {};
  for (const { channel, lane } of saved.lanes) {
    const free = [...have, ...added].filter((c) => c.voice === channel.voice && !used.has(c.id));
    let target = free.find((c) => c.name === channel.name) ?? free[0];
    if (!target) added.push((target = { ...channel, id: newId(), sampleAssetId: null }));
    used.add(target.id);
    lanes[target.id] = structuredClone(lane);
  }
  return { pattern: { id, type: 'drum', name: saved.name, length: saved.length, swing: saved.swing, lanes }, added };
}

export const CATEGORIES = ['Kick', 'Clap & snare', 'Hi-hats', 'Percussion', 'Full beats', 'Bass', 'Acid', 'Melody', 'Arp', 'Chords', 'Pads'] as const;
export type Category = (typeof CATEGORIES)[number];

const DRUM_GROUPS: [Category, DrumVoice[]][] = [
  ['Kick', ['kick']], ['Clap & snare', ['clap', 'snare']], ['Hi-hats', ['chat', 'ohat', 'ride', 'shaker']], ['Percussion', ['perc', 'tom', 'fx']],
];
/** A beat using one group of instruments belongs to that group; anything mixed is a full beat. */
export function drumCategory(voices: DrumVoice[]): Category {
  return DRUM_GROUPS.find(([, group]) => voices.length && voices.every((v) => group.includes(v)))?.[0] ?? 'Full beats';
}

/** Melodies are told apart by the instrument they were made for, then by their shape. */
export function noteCategory(name: string, synth: SynthParams | undefined, notes: { start: number }[]): Category {
  if (synth?.engine === 'bass') return 'Bass';
  if (synth?.engine === 'acid') return 'Acid';
  if (synth?.engine === 'atmos') return 'Pads';
  if (/\barp\b/i.test(name)) return 'Arp';
  const together = new Map<string, number>();
  for (const n of notes) together.set(n.start.toFixed(3), (together.get(n.start.toFixed(3)) ?? 0) + 1);
  return [...together.values()].some((count) => count >= 3) ? 'Chords' : 'Melody';
}

export const savedCategory = (s: SavedPattern): Category =>
  s.type === 'notes' ? noteCategory(s.name, s.synth, s.notes) : drumCategory(s.lanes.filter((l) => l.lane.steps.some(Boolean)).map((l) => l.channel.voice));

/** Single-instrument beats, so that each drum part can be picked on its own. */
const PARTS: [string, DrumVoice, string][] = [
  ['Four on the floor', 'kick', 'X...X...X...X...'],
  ['Rolling end', 'kick', 'X...X...X...X..r'],
  ['Syncopated', 'kick', 'X..oX...X..oX.o.'],
  ['Broken', 'kick', 'X.....X...X.....'],
  ['Half-time', 'kick', 'X.......X.......'],
  ['Double ending', 'kick', 'X...X...X...X.xx'],
  ['Backbeat clap', 'clap', '....x.......x...'],
  ['Clap with pickup', 'clap', '....x.......x..o'],
  ['Backbeat snare', 'snare', '....X.......X...'],
  ['Snare fill', 'snare', '....x.......x.xx'],
  ['Offbeat open hat', 'ohat', '..x...x...x...x.'],
  ['Sixteenth hats', 'chat', 'xoxoxoxoxoxoxoxo'],
  ['Driving hats', 'chat', 'ooxoooxoooxoooxo'],
  ['Gallop hats', 'chat', 'x.xxx.xxx.xxx.xx'],
  ['Shaker flow', 'shaker', 'o.oxo.oxo.oxo.ox'],
  ['Offbeat ride', 'ride', '..o...o...o...o.'],
  ['Sparse perc', 'perc', '...o..o....o..o.'],
  ['Three against four', 'perc', 'x..x..x..x..'],
  ['Busy perc', 'perc', '.x..x.x..x..x.x.'],
  ['Tom accent', 'tom', '..........o...o.'],
];

let factory: SavedPattern[] | null = null;
/** The note patterns of the demo templates, the drum rhythm presets and the single-instrument parts. */
export function factoryPatterns(): SavedPattern[] {
  if (factory) return factory;
  const out: SavedPattern[] = [];
  const seen = new Set<string>();
  for (const template of TEMPLATES) {
    const p = template.build();
    for (const x of p.patterns) {
      const track = p.tracks.find((t) => t.clips.some((c) => c.patternId === x.id));
      if (x.type !== 'notes' || !track || !x.notes.length) continue;
      const content = JSON.stringify(x.notes.map((n) => [n.start, n.pitch, n.length]));
      if (seen.has(content)) continue;
      seen.add(content);
      out.push({ ...toSaved(x, track, p.key, `${x.name} · ${template.name}`), id: `factory-${out.length}` });
    }
  }
  for (const r of RHYTHM_PRESETS) {
    const lanes = DRUM_VOICES.filter((v) => r.lanes[v]).map((v) => ({ channel: kit(drumChannel(v)), lane: parseLane(r.lanes[v]!) }));
    out.push({ id: `factory-${out.length}`, name: r.name, type: 'drum', length: 16, swing: r.swing, lanes });
  }
  for (const [name, voice, text] of PARTS) {
    out.push({ id: `factory-${out.length}`, name, type: 'drum', length: 16, swing: 0, lanes: [{ channel: kit(drumChannel(voice)), lane: parseLane(text) }] });
  }
  return (factory = out);
}

const fail = (what: string): never => { throw new Error(`Invalid pattern: ${what}`); };
const num = (v: unknown, what: string, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fail(what));
const str = (v: unknown, what: string) => (typeof v === 'string' && v.trim() && v.length <= 120 ? v : fail(what));
const list = (v: unknown, what: string, max: number): any[] => (Array.isArray(v) && v.length <= max ? v : fail(what));

/** Saved patterns are read back from disk and arrive over IPC, so both are checked here. */
export function parseSavedPattern(raw: unknown): SavedPattern {
  const x = raw as any;
  if (!x || typeof x !== 'object') fail('not an object');
  str(x.id, 'id'); str(x.name, 'name'); num(x.length, 'length', 0.25, 1024);
  if (x.type === 'notes') {
    num(x.root, 'root', 0, 11);
    for (const n of list(x.notes, 'notes', 4000)) {
      num(n.start, 'note.start', 0, 1024); num(n.length, 'note.length', 0.001, 1024); num(n.pitch, 'note.pitch', 0, 127); num(n.velocity, 'note.velocity', 0, 1);
      if (typeof n.slide !== 'boolean') fail('note.slide');
    }
    if (!x.synth || typeof x.synth !== 'object') fail('synth');
    for (const [k, v] of Object.entries(x.synth)) if (typeof v === 'number') num(v, `synth.${k}`, -1e5, 1e5);
    num(x.synth.unison, 'synth.unison', 1, 7); num(x.synth.cutoff, 'synth.cutoff', 20, 20000);
  } else if (x.type === 'drum') {
    num(x.swing, 'swing', 0, 0.75);
    for (const { channel, lane } of list(x.lanes, 'lanes', 64)) {
      str(channel?.name, 'channel.name');
      if (!(DRUM_VOICES as readonly string[]).includes(channel.voice)) fail('channel.voice');
      for (const k of ['volumeDb', 'pan', 'pitch', 'attack', 'decay', 'sustain', 'release', 'cutoff', 'drive', 'tone', 'body', 'punch', 'click', 'sub']) num(channel[k], `channel.${k}`, -90, 24000);
      num(lane?.length, 'lane.length', 1, 1024);
      for (const s of list(lane.steps, 'lane.steps', 1024)) {
        if (s === null) continue;
        num(s.v, 'step.v', 0, 1); num(s.p, 'step.p', 0, 1); num(s.m, 'step.m', -0.5, 0.5); num(s.r, 'step.r', 1, 4);
      }
    }
  } else fail('type');
  return x as SavedPattern;
}
