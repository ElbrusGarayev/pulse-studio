import { produce } from 'immer';
import {
  createTrack, newId, patternSeconds, toSample,
  type Asset, type Clip, type DrumChannel, type Effect, type Note, type Pattern, type Project, type Step, type SynthParams, type Track, type TrackKind,
} from '../../project-model/src/index.ts';

export type Command =
  | { type: 'SetProjectInfo'; patch: Partial<Pick<Project, 'name' | 'artist' | 'key' | 'timeSignature'>> }
  | { type: 'SetProjectTempo'; bpm: number }
  | { type: 'CreateTrack'; id?: string; name?: string; kind?: TrackKind; channels?: DrumChannel[]; synth?: SynthParams; volumeDb?: number }
  | { type: 'SetSynth'; trackId: string; patch: Partial<SynthParams> }
  | { type: 'SetDrumChannel'; trackId: string; channelId: string; patch: Partial<Omit<DrumChannel, 'id'>> }
  | { type: 'AddDrumChannel'; trackId: string; channel: DrumChannel }
  | { type: 'CreatePattern'; pattern: Pattern }
  | { type: 'RenamePattern'; patternId: string; name: string }
  | { type: 'SetPatternLength'; patternId: string; length: number }
  | { type: 'SetSwing'; patternId: string; swing: number }
  | { type: 'SetStep'; patternId: string; channelId: string; index: number; step: Step | null }
  | { type: 'SetLane'; patternId: string; channelId: string; steps: (Step | null)[]; length: number }
  | { type: 'SetNotes'; patternId: string; notes: Note[] }
  | { type: 'AddPatternClip'; trackId: string; patternId: string; start: number; duration?: number; id?: string }
  | { type: 'SetClipPattern'; clipId: string; patternId: string }
  | { type: 'MakePatternUnique'; clipId: string }
  | { type: 'AddEffect'; target: string; effect: Effect }
  | { type: 'RemoveEffect'; target: string; effectId: string }
  | { type: 'MoveEffect'; target: string; effectId: string; toIndex: number }
  | { type: 'SetEffect'; target: string; effectId: string; bypass?: boolean; mix?: number; params?: Record<string, number> }
  | { type: 'DeleteTrack'; trackId: string }
  | { type: 'DuplicateTrack'; trackId: string }
  | { type: 'ReorderTrack'; trackId: string; toIndex: number }
  | { type: 'SetTrack'; trackId: string; patch: Partial<Pick<Track, 'name' | 'color' | 'volumeDb' | 'pan' | 'mute' | 'solo' | 'height'>> }
  | { type: 'SetMasterVolume'; volumeDb: number }
  | { type: 'AddAsset'; asset: Asset }
  | { type: 'AddAudioClip'; trackId: string; assetId: string; start: number; id?: string }
  | { type: 'MoveClips'; moves: { clipId: string; start: number; trackId?: string }[] }
  | { type: 'TrimClip'; clipId: string; edge: 'start' | 'end'; time: number }
  | { type: 'SetClip'; clipId: string; patch: Partial<Pick<Clip, 'name' | 'gainDb' | 'fadeIn' | 'fadeOut'>> }
  | { type: 'SplitClips'; clipIds: string[]; time: number }
  | { type: 'DeleteClips'; clipIds: string[] }
  | { type: 'InsertClips'; clips: { trackId: string; clip: Clip }[] }
  | { type: 'DuplicateClips'; clipIds: string[] }
  | { type: 'Crossfade'; clipIds: [string, string] }
  | { type: 'DeleteTime'; start: number; end: number }
  | { type: 'InsertTime'; start: number; length: number }
  | { type: 'DuplicateSection'; start: number; end: number }
  | { type: 'SetLoop'; patch: Partial<Project['loop']> }
  | { type: 'AddMarker'; time: number; name: string }
  | { type: 'SetMarker'; markerId: string; name?: string; time?: number }
  | { type: 'DeleteMarker'; markerId: string };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const MIN_CLIP = 0.002;

function finite(...values: number[]) {
  if (values.some((v) => !Number.isFinite(v))) throw new Error('Command contains a non-numeric value');
}

function locate(p: Project, clipId: string) {
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index >= 0) return { track, index, clip: track.clips[index] };
  }
  throw new Error(`Clip not found: ${clipId}`);
}

function findPattern(p: Project, id: string): Pattern {
  const x = p.patterns.find((q) => q.id === id);
  if (!x) throw new Error(`Pattern not found: ${id}`);
  return x;
}

/** "master" or a track id. */
function chain(p: Project, target: string): Effect[] {
  return target === 'master' ? p.masterEffects : findTrack(p, target).effects;
}

const fits = (t: Track, c: Clip, p: Project) =>
  c.assetId ? t.kind === 'audio' : t.kind === (findPattern(p, c.patternId!).type === 'drum' ? 'drum' : 'synth');

function moveClip(p: Project, from: Track, index: number, toId: string) {
  const to = findTrack(p, toId);
  const clip = from.clips[index];
  if (!fits(to, clip, p)) throw new Error(`A ${clip.assetId ? 'audio' : 'pattern'} clip cannot go on a ${to.kind} track.`);
  from.clips.splice(index, 1);
  to.clips.push(clip);
}

function findTrack(p: Project, id: string): Track {
  const t = p.tracks.find((x) => x.id === id);
  if (!t) throw new Error(`Track not found: ${id}`);
  return t;
}

function fitFades(c: Clip) {
  c.fadeIn = clamp(c.fadeIn, 0, c.duration);
  c.fadeOut = clamp(c.fadeOut, 0, c.duration - c.fadeIn);
}

/** Splits `c` at absolute time `t`; returns the right-hand part, or null if `t` is outside. */
function splitClip(c: Clip, t: number): Clip | null {
  const head = t - c.start;
  if (head < MIN_CLIP || c.duration - head < MIN_CLIP) return null;
  const right: Clip = { ...c, id: newId(), start: t, offset: c.offset + head, duration: c.duration - head, fadeIn: 0 };
  c.duration = head;
  c.fadeOut = 0;
  fitFades(c);
  fitFades(right);
  return right;
}

function splitAllAt(p: Project, t: number) {
  for (const track of p.tracks) {
    for (const c of [...track.clips]) {
      const right = splitClip(c, t);
      if (right) track.clips.push(right);
    }
  }
}

function insertTime(p: Project, at: number, length: number) {
  splitAllAt(p, at);
  for (const track of p.tracks) for (const c of track.clips) if (c.start >= at - 1e-9) c.start += length;
  for (const m of p.markers) if (m.time >= at - 1e-9) m.time += length;
}

export function applyCommand(project: Project, cmd: Command): Project {
  return produce(project, (p) => {
    const s = (t: number) => toSample(t, p.sampleRate);
    switch (cmd.type) {
      case 'SetProjectInfo': Object.assign(p, cmd.patch); break;
      case 'SetProjectTempo': {
        finite(cmd.bpm);
        const bpm = clamp(cmd.bpm, 20, 400);
        // Pattern material is musical: it keeps its bar position. Audio is not warped, so it stays put.
        const k = p.bpm / bpm;
        let hasAudio = false, hasPatterns = false;
        for (const t of p.tracks) for (const c of t.clips) {
          if (c.assetId) { hasAudio = true; continue; }
          hasPatterns = true;
          c.start = s(c.start * k); c.duration = s(c.duration * k); c.offset *= k; c.fadeIn *= k; c.fadeOut *= k;
        }
        if (hasPatterns && !hasAudio) {
          p.loop.start *= k; p.loop.end *= k;
          for (const m of p.markers) m.time *= k;
        }
        p.bpm = bpm;
        break;
      }
      case 'CreateTrack': {
        const t = createTrack(p.tracks.length, cmd.name);
        if (cmd.id) t.id = cmd.id;
        if (cmd.volumeDb !== undefined) t.volumeDb = clamp(cmd.volumeDb, -90, 12);
        t.kind = cmd.kind ?? 'audio';
        if (t.kind === 'drum') { if (!cmd.channels) throw new Error('A drum track needs channels'); t.channels = cmd.channels; }
        if (t.kind === 'synth') { if (!cmd.synth) throw new Error('A synth track needs an instrument'); t.synth = cmd.synth; }
        p.tracks.push(t);
        break;
      }
      case 'DeleteTrack': p.tracks = p.tracks.filter((t) => t.id !== cmd.trackId); break;
      case 'DuplicateTrack': {
        const i = p.tracks.findIndex((t) => t.id === cmd.trackId);
        const src = findTrack(p, cmd.trackId);
        p.tracks.splice(i + 1, 0, {
          ...src, id: newId(), name: `${src.name} copy`, solo: false,
          clips: src.clips.map((c) => ({ ...c, id: newId() })),
          effects: src.effects.map((e) => ({ ...e, id: newId() })),
        });
        break;
      }
      case 'ReorderTrack': {
        const t = findTrack(p, cmd.trackId);
        p.tracks.splice(p.tracks.indexOf(t), 1);
        p.tracks.splice(clamp(cmd.toIndex, 0, p.tracks.length), 0, t);
        break;
      }
      case 'SetTrack': {
        const t = findTrack(p, cmd.trackId);
        Object.assign(t, cmd.patch);
        finite(t.volumeDb, t.pan, t.height);
        t.volumeDb = clamp(t.volumeDb, -90, 12);
        t.pan = clamp(t.pan, -1, 1);
        t.height = clamp(t.height, 48, 240);
        break;
      }
      case 'SetMasterVolume': finite(cmd.volumeDb); p.masterVolumeDb = clamp(cmd.volumeDb, -90, 12); break;
      case 'AddAsset': if (!p.assets.some((a) => a.id === cmd.asset.id)) p.assets.push(cmd.asset); break;
      case 'SetSynth': {
        const t = findTrack(p, cmd.trackId);
        if (!t.synth) throw new Error('Not a synth track');
        Object.assign(t.synth, cmd.patch);
        t.synth.unison = Math.round(clamp(t.synth.unison, 1, 7));
        t.synth.cutoff = clamp(t.synth.cutoff, 20, 20000);
        t.synth.resonance = clamp(t.synth.resonance, 0, 1);
        break;
      }
      case 'SetDrumChannel': {
        const c = findTrack(p, cmd.trackId).channels?.find((x) => x.id === cmd.channelId);
        if (!c) throw new Error('Drum channel not found');
        if (cmd.patch.sampleAssetId && !p.assets.some((a) => a.id === cmd.patch.sampleAssetId)) throw new Error('Unknown audio asset');
        Object.assign(c, cmd.patch);
        break;
      }
      case 'AddDrumChannel': findTrack(p, cmd.trackId).channels!.push(cmd.channel); break;
      case 'CreatePattern': p.patterns.push(cmd.pattern); break;
      case 'RenamePattern': findPattern(p, cmd.patternId).name = cmd.name; break;
      case 'SetPatternLength': {
        finite(cmd.length);
        const x = findPattern(p, cmd.patternId);
        x.length = x.type === 'drum' ? Math.round(clamp(cmd.length, 1, 1024)) : clamp(cmd.length, 1, 256);
        if (x.type === 'drum') {
          // Lanes that ran the full pattern follow it; polyrhythmic lanes keep their own length.
          const prev = findPattern(project, cmd.patternId).length;
          for (const lane of Object.values(x.lanes)) if (lane.length === prev) lane.length = x.length;
        }
        break;
      }
      case 'SetSwing': { const x = findPattern(p, cmd.patternId); if (x.type === 'drum') x.swing = clamp(cmd.swing, 0, 0.75); break; }
      case 'SetStep': {
        const x = findPattern(p, cmd.patternId);
        if (x.type !== 'drum') throw new Error('Not a drum pattern');
        const lane = (x.lanes[cmd.channelId] ??= { steps: [], length: x.length });
        while (lane.steps.length <= cmd.index) lane.steps.push(null);
        lane.steps[cmd.index] = cmd.step;
        break;
      }
      case 'SetLane': {
        const x = findPattern(p, cmd.patternId);
        if (x.type !== 'drum') throw new Error('Not a drum pattern');
        x.lanes[cmd.channelId] = { steps: cmd.steps, length: Math.round(clamp(cmd.length, 1, 1024)) };
        break;
      }
      case 'SetNotes': {
        const x = findPattern(p, cmd.patternId);
        if (x.type !== 'notes') throw new Error('Not a note pattern');
        x.notes = cmd.notes.map((n) => ({ ...n, start: Math.max(0, n.start), length: Math.max(1 / 64, n.length), pitch: Math.round(clamp(n.pitch, 0, 127)), velocity: clamp(n.velocity, 0.01, 1) }));
        break;
      }
      case 'AddPatternClip': {
        finite(cmd.start);
        const x = findPattern(p, cmd.patternId), t = findTrack(p, cmd.trackId);
        const clip: Clip = { id: cmd.id ?? newId(), patternId: x.id, name: x.name, start: s(Math.max(0, cmd.start)), offset: 0, duration: s(cmd.duration ?? patternSeconds(p, x)), gainDb: 0, fadeIn: 0, fadeOut: 0 };
        if (!fits(t, clip, p)) throw new Error('That pattern does not belong on this kind of track.');
        t.clips.push(clip);
        break;
      }
      case 'SetClipPattern': {
        const { clip } = locate(p, cmd.clipId);
        const x = findPattern(p, cmd.patternId);
        if (!clip.patternId || findPattern(p, clip.patternId).type !== x.type) throw new Error('That pattern does not fit this clip.');
        clip.patternId = x.id;
        clip.name = x.name;
        clip.offset = 0;
        break;
      }
      case 'MakePatternUnique': {
        const { clip } = locate(p, cmd.clipId);
        const source = findPattern(project, clip.patternId!);
        const copy = { ...structuredClone(source), id: newId(), name: `${source.name} copy` };
        p.patterns.push(copy);
        clip.patternId = copy.id;
        clip.name = copy.name;
        break;
      }
      case 'AddEffect': chain(p, cmd.target).push(cmd.effect); break;
      case 'RemoveEffect': {
        const list = chain(p, cmd.target);
        const i = list.findIndex((e) => e.id === cmd.effectId);
        if (i >= 0) list.splice(i, 1);
        break;
      }
      case 'MoveEffect': {
        const list = chain(p, cmd.target);
        const i = list.findIndex((e) => e.id === cmd.effectId);
        if (i >= 0) list.splice(clamp(cmd.toIndex, 0, list.length - 1), 0, ...list.splice(i, 1));
        break;
      }
      case 'SetEffect': {
        const e = chain(p, cmd.target).find((x) => x.id === cmd.effectId);
        if (!e) throw new Error('Effect not found');
        if (cmd.bypass !== undefined) e.bypass = cmd.bypass;
        if (cmd.mix !== undefined) e.mix = clamp(cmd.mix, 0, 1);
        if (cmd.params) { finite(...Object.values(cmd.params)); Object.assign(e.params, cmd.params); }
        break;
      }
      case 'AddAudioClip': {
        finite(cmd.start);
        const a = p.assets.find((x) => x.id === cmd.assetId);
        if (!a) throw new Error('Unknown audio asset');
        {
          const t = findTrack(p, cmd.trackId);
          if (t.kind !== 'audio') throw new Error('Audio clips go on audio tracks.');
        }
        findTrack(p, cmd.trackId).clips.push({
          id: cmd.id ?? newId(), assetId: a.id, name: a.name, start: s(Math.max(0, cmd.start)),
          offset: 0, duration: a.duration, gainDb: 0, fadeIn: 0, fadeOut: 0,
        });
        break;
      }
      case 'MoveClips':
        for (const m of cmd.moves) {
          finite(m.start);
          const { track, index, clip } = locate(p, m.clipId);
          clip.start = s(Math.max(0, m.start));
          if (m.trackId && m.trackId !== track.id) moveClip(p, track, index, m.trackId);
        }
        break;
      case 'TrimClip': {
        finite(cmd.time);
        const { clip } = locate(p, cmd.clipId);
        // Audio is limited by its source; a pattern loops, so it can be drawn out freely in both directions.
        const length = clip.assetId ? p.assets.find((x) => x.id === clip.assetId)!.duration : null;
        const phase = (v: number) => {
          const n = patternSeconds(p, findPattern(p, clip.patternId!));
          return ((v % n) + n) % n;
        };
        if (cmd.edge === 'start') {
          const end = clip.start + clip.duration;
          const t = s(clamp(cmd.time, length === null ? 0 : Math.max(0, clip.start - clip.offset), end - MIN_CLIP));
          const offset = clip.offset + (t - clip.start);
          clip.offset = length === null ? phase(offset) : Math.max(0, offset);
          clip.duration = end - t;
          clip.start = t;
        } else {
          const t = s(clamp(cmd.time, clip.start + MIN_CLIP, length === null ? 1e6 : clip.start + length - clip.offset));
          clip.duration = t - clip.start;
        }
        fitFades(clip);
        break;
      }
      case 'SetClip': {
        const { clip } = locate(p, cmd.clipId);
        Object.assign(clip, cmd.patch);
        finite(clip.gainDb, clip.fadeIn, clip.fadeOut);
        clip.gainDb = clamp(clip.gainDb, -90, 36);
        fitFades(clip);
        break;
      }
      case 'SplitClips': {
        finite(cmd.time);
        const t = s(cmd.time);
        for (const id of cmd.clipIds) {
          const { track, clip } = locate(p, id);
          const right = splitClip(clip, t);
          if (right) track.clips.push(right);
        }
        break;
      }
      case 'DeleteClips': {
        const ids = new Set(cmd.clipIds);
        for (const t of p.tracks) t.clips = t.clips.filter((c) => !ids.has(c.id));
        break;
      }
      case 'InsertClips':
        for (const { trackId, clip } of cmd.clips) {
          if (clip.assetId && !p.assets.some((a) => a.id === clip.assetId)) throw new Error('Unknown audio asset');
          const track = findTrack(p, trackId);
          if (!fits(track, clip, p)) throw new Error('That clip does not belong on this kind of track.');
          track.clips.push({ ...clip, start: s(Math.max(0, clip.start)) });
        }
        break;
      case 'DuplicateClips': {
        const found = cmd.clipIds.map((id) => locate(p, id));
        if (!found.length) break;
        const from = Math.min(...found.map((f) => f.clip.start));
        const to = Math.max(...found.map((f) => f.clip.start + f.clip.duration));
        for (const f of found) f.track.clips.push({ ...f.clip, id: newId(), start: s(f.clip.start + (to - from)) });
        break;
      }
      case 'Crossfade': {
        const [a, b] = cmd.clipIds.map((id) => locate(p, id)).sort((x, y) => x.clip.start - y.clip.start);
        const overlap = a.clip.start + a.clip.duration - b.clip.start;
        if (a.track.id !== b.track.id || overlap <= 0) throw new Error('Crossfade needs two overlapping clips on one track');
        a.clip.fadeOut = overlap;
        b.clip.fadeIn = overlap;
        fitFades(a.clip);
        fitFades(b.clip);
        break;
      }
      case 'DeleteTime': {
        finite(cmd.start, cmd.end);
        const a = s(Math.max(0, cmd.start)), b = s(cmd.end);
        if (b <= a) break;
        splitAllAt(p, a);
        splitAllAt(p, b);
        for (const t of p.tracks) {
          t.clips = t.clips.filter((c) => !(c.start >= a - 1e-9 && c.start + c.duration <= b + 1e-9));
          for (const c of t.clips) if (c.start >= b - 1e-9) c.start = s(c.start - (b - a));
        }
        p.markers = p.markers.filter((m) => m.time < a || m.time >= b);
        for (const m of p.markers) if (m.time >= b) m.time -= b - a;
        break;
      }
      case 'InsertTime': finite(cmd.start, cmd.length); if (cmd.length > 0) insertTime(p, s(cmd.start), s(cmd.length)); break;
      case 'DuplicateSection': {
        finite(cmd.start, cmd.end);
        const a = s(Math.max(0, cmd.start)), b = s(cmd.end), len = b - a;
        if (len <= 0) break;
        splitAllAt(p, a);
        splitAllAt(p, b);
        const copies = p.tracks.map((t) => t.clips.filter((c) => c.start >= a - 1e-9 && c.start + c.duration <= b + 1e-9).map((c) => ({ ...c, id: newId(), start: s(c.start + len) })));
        const markers = p.markers.filter((m) => m.time >= a && m.time < b).map((m) => ({ ...m, id: newId(), time: m.time + len }));
        insertTime(p, b, len);
        p.tracks.forEach((t, i) => t.clips.push(...copies[i]));
        p.markers.push(...markers);
        break;
      }
      case 'SetLoop': {
        Object.assign(p.loop, cmd.patch);
        finite(p.loop.start, p.loop.end);
        p.loop.start = Math.max(0, p.loop.start);
        p.loop.end = Math.max(p.loop.start + 0.05, p.loop.end);
        break;
      }
      case 'AddMarker': finite(cmd.time); p.markers.push({ id: newId(), time: Math.max(0, cmd.time), name: cmd.name }); break;
      case 'SetMarker': {
        const m = p.markers.find((x) => x.id === cmd.markerId);
        if (m) { if (cmd.name !== undefined) m.name = cmd.name; if (cmd.time !== undefined) m.time = Math.max(0, cmd.time); }
        break;
      }
      case 'DeleteMarker': p.markers = p.markers.filter((m) => m.id !== cmd.markerId); break;
      default: { const never: never = cmd; throw new Error(`Unknown command ${JSON.stringify(never)}`); }
    }
  });
}
