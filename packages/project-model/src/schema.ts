import { DRUM_VOICES, SCHEMA_VERSION, type Project } from './types.ts';

/** Upgrades keyed by the version they start from. */
const MIGRATIONS: Record<number, (p: any) => any> = {
  1: (p) => ({ ...p, schemaVersion: 2, masterEffects: [], patterns: [], tracks: (p.tracks ?? []).map((t: any) => ({ ...t, kind: 'audio', effects: [] })) }),
};

const fail = (what: string): never => { throw new Error(`Invalid project file: ${what}`); };
const num = (v: unknown, what: string, min = -Infinity, max = Infinity) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fail(what);
const str = (v: unknown, what: string) => (typeof v === 'string' && v.length < 512 ? v : fail(what));
const bool = (v: unknown, what: string) => (typeof v === 'boolean' ? v : fail(what));
const arr = (v: unknown, what: string): any[] => (Array.isArray(v) ? v : fail(what));

export const isSafeAssetFile = (f: unknown): f is string => typeof f === 'string' && /^[A-Za-z0-9_-]{1,80}\.[a-z0-9]{2,5}$/.test(f);

export function parseProject(raw: unknown): Project {
  if (!raw || typeof raw !== 'object') fail('not an object');
  let p = raw as any;
  let version = num(p.schemaVersion, 'schemaVersion', 1);
  if (version > SCHEMA_VERSION) throw new Error(`This project was saved by a newer version of PULSE Studio (schema ${version}).`);
  while (version < SCHEMA_VERSION) { p = MIGRATIONS[version](p); version = p.schemaVersion; }

  str(p.id, 'id'); str(p.name, 'name'); str(p.artist, 'artist'); str(p.key, 'key');
  num(p.bpm, 'bpm', 20, 400);
  num(p.timeSignature?.num, 'timeSignature', 1, 32); num(p.timeSignature?.den, 'timeSignature', 1, 32);
  num(p.sampleRate, 'sampleRate', 8000, 192000);
  num(p.masterVolumeDb, 'masterVolumeDb', -90, 12);
  const assets = new Set<string>();
  for (const a of arr(p.assets, 'assets')) {
    assets.add(str(a.id, 'asset.id'));
    if (!isSafeAssetFile(a.file)) fail('asset.file');
    str(a.name, 'asset.name'); num(a.duration, 'asset.duration', 0); num(a.sampleRate, 'asset.sampleRate', 1); num(a.channels, 'asset.channels', 1, 64);
  }
  const patterns = new Map<string, string>();
  for (const x of arr(p.patterns, 'patterns')) {
    patterns.set(str(x.id, 'pattern.id'), x.type);
    str(x.name, 'pattern.name'); num(x.length, 'pattern.length', 0.25, 1024);
    if (x.type === 'drum') {
      num(x.swing, 'pattern.swing', 0, 0.75);
      for (const lane of Object.values<any>(x.lanes ?? fail('pattern.lanes'))) {
        num(lane.length, 'lane.length', 1, 1024);
        for (const st of arr(lane.steps, 'lane.steps')) {
          if (st === null) continue;
          num(st.v, 'step.v', 0, 1); num(st.p, 'step.p', 0, 1); num(st.m, 'step.m', -0.5, 0.5); num(st.r, 'step.r', 1, 4); bool(st.flam, 'step.flam');
        }
      }
    } else if (x.type === 'notes') {
      for (const n of arr(x.notes, 'pattern.notes')) {
        str(n.id, 'note.id'); num(n.start, 'note.start', 0, 1024); num(n.length, 'note.length', 0.001, 1024); num(n.pitch, 'note.pitch', 0, 127); num(n.velocity, 'note.velocity', 0, 1); bool(n.slide, 'note.slide');
      }
    } else fail('pattern.type');
  }
  const effects = (list: unknown) => {
    for (const e of arr(list, 'effects')) {
      str(e.id, 'effect.id'); bool(e.bypass, 'effect.bypass'); num(e.mix, 'effect.mix', 0, 1);
      if (!['eq', 'filter', 'compressor', 'saturator', 'delay', 'reverb'].includes(e.type)) fail('effect.type');
      for (const v of Object.values(e.params ?? fail('effect.params'))) num(v, 'effect.param', -1e5, 1e5);
    }
  };
  effects(p.masterEffects);
  for (const t of arr(p.tracks, 'tracks')) {
    str(t.id, 'track.id'); str(t.name, 'track.name'); str(t.color, 'track.color');
    num(t.volumeDb, 'track.volumeDb', -90, 12); num(t.pan, 'track.pan', -1, 1); bool(t.mute, 'track.mute'); bool(t.solo, 'track.solo'); num(t.height, 'track.height', 30, 400);
    effects(t.effects);
    if (!['audio', 'drum', 'synth'].includes(t.kind)) fail('track.kind');
    if (t.kind === 'drum') {
      for (const c of arr(t.channels, 'track.channels')) {
        str(c.id, 'channel.id'); str(c.name, 'channel.name');
        if (!(DRUM_VOICES as readonly string[]).includes(c.voice)) fail('channel.voice');
        if (c.sampleAssetId !== null && !assets.has(c.sampleAssetId)) fail('channel refers to a missing asset');
        for (const k of ['volumeDb', 'pan', 'pitch', 'attack', 'decay', 'sustain', 'release', 'cutoff', 'drive', 'tone', 'body', 'punch', 'click', 'sub']) num(c[k], `channel.${k}`, -90, 24000);
      }
    }
    if (t.kind === 'synth') {
      for (const [k, v] of Object.entries(t.synth ?? fail('track.synth'))) if (typeof v === 'number') num(v, `synth.${k}`, -1e5, 1e5);
      num(t.synth.unison, 'synth.unison', 1, 7); num(t.synth.cutoff, 'synth.cutoff', 20, 20000);
    }
    for (const c of arr(t.clips, 'track.clips')) {
      str(c.id, 'clip.id'); str(c.name, 'clip.name');
      if (c.assetId !== undefined) { if (!assets.has(c.assetId) || t.kind !== 'audio') fail('clip refers to a missing asset'); }
      else if (patterns.get(c.patternId) !== (t.kind === 'drum' ? 'drum' : t.kind === 'synth' ? 'notes' : '')) fail('clip refers to a missing or mismatched pattern');
      num(c.start, 'clip.start', 0); num(c.offset, 'clip.offset', 0); num(c.duration, 'clip.duration', 0);
      num(c.gainDb, 'clip.gainDb', -90, 36); num(c.fadeIn, 'clip.fadeIn', 0); num(c.fadeOut, 'clip.fadeOut', 0);
    }
  }
  for (const m of arr(p.markers, 'markers')) { str(m.id, 'marker.id'); str(m.name, 'marker.name'); num(m.time, 'marker.time', 0); }
  bool(p.loop?.enabled, 'loop'); num(p.loop.start, 'loop.start', 0); num(p.loop.end, 'loop.end', 0);
  arr(p.exports, 'exports');
  return p as Project;
}
