/**
 * The single description of how a project sounds. Realtime playback and offline export
 * both build their graph here, so they cannot drift apart.
 */
import type { Clip, Project, Track } from '../../project-model/src/index.ts';
import { clipHits, type Hit } from '../../sequencer/src/events.ts';
import { FxChain } from './effects-graph.ts';

export const dbToGain = (db: number) => (db <= -90 ? 0 : 10 ** (db / 20));

export function trackGain(p: Project, t: Track): number {
  const anySolo = p.tracks.some((x) => x.solo);
  return t.mute || (anySolo && !t.solo) ? 0 : dbToGain(t.volumeDb);
}

export interface TrackNodes { input: GainNode; fader: GainNode; panner: StereoPannerNode; chain: FxChain; }
export interface Mix { tracks: Map<string, TrackNodes>; bus: GainNode; chain: FxChain; master: GainNode; }

const stereo = (ctx: BaseAudioContext) => new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });

export function createMix(ctx: BaseAudioContext, p: Project, destination: AudioNode): Mix {
  const bus = stereo(ctx), master = ctx.createGain();
  master.gain.value = dbToGain(p.masterVolumeDb);
  master.connect(destination);
  const mix: Mix = { tracks: new Map(), bus, master, chain: new FxChain(ctx, bus, master, p.masterEffects, p.bpm) };
  for (const t of p.tracks) addTrack(ctx, p, mix, t);
  return mix;
}

export function addTrack(ctx: BaseAudioContext, p: Project, mix: Mix, t: Track): TrackNodes {
  // Upmix to stereo first: a centred stereo panner is then exactly unity gain.
  const input = stereo(ctx);
  const fader = ctx.createGain();
  const panner = ctx.createStereoPanner();
  fader.gain.value = trackGain(p, t);
  panner.pan.value = t.pan;
  const chain = new FxChain(ctx, input, fader, t.effects, p.bpm);
  fader.connect(panner).connect(mix.bus);
  const nodes = { input, fader, panner, chain };
  mix.tracks.set(t.id, nodes);
  return nodes;
}

/** Linear fade envelope at `x` seconds from the clip start (without clip gain). */
export function fadeAt(c: Clip, x: number): number {
  let v = 1;
  if (c.fadeIn > 0 && x < c.fadeIn) v *= Math.max(0, x / c.fadeIn);
  if (c.fadeOut > 0 && x > c.duration - c.fadeOut) v *= Math.max(0, (c.duration - x) / c.fadeOut);
  return v;
}

export interface Voice { source: AudioBufferSourceNode; gain: GainNode; when: number; }

/** Gain automation for a clip from clip-local time x0 (heard at `when`) up to x1. */
function envelope(gain: AudioParam, clip: Clip, x0: number, x1: number, when: number) {
  const level = dbToGain(clip.gainDb);
  gain.setValueAtTime(level * fadeAt(clip, x0), when);
  if (clip.fadeIn > 0 || clip.fadeOut > 0) {
    const points = [clip.fadeIn, clip.duration - clip.fadeOut, x1].filter((x) => x > x0 && x <= x1).sort((a, b) => a - b);
    for (const x of points) gain.linearRampToValueAtTime(level * fadeAt(clip, x), when + (x - x0));
  }
}

/** Audio clips audible in project range [from, to). `from` sounds at context time `at`. */
export function scheduleAudio(
  ctx: BaseAudioContext, p: Project, buffers: ReadonlyMap<string, AudioBuffer>,
  from: number, to: number, at: number, output: (trackId: string) => AudioNode,
): Voice[] {
  const voices: Voice[] = [];
  for (const track of p.tracks) {
    for (const clip of track.clips) {
      if (!clip.assetId) continue;
      const s = Math.max(from, clip.start);
      const e = Math.min(to, clip.start + clip.duration);
      if (e - s <= 1e-7) continue;
      const buffer = buffers.get(clip.assetId);
      if (!buffer) continue;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      const x0 = s - clip.start;
      const when = at + (s - from);
      envelope(gain.gain, clip, x0, e - clip.start, when);
      source.connect(gain).connect(output(track.id));
      source.start(when, clip.offset + x0, e - s);
      source.onended = () => gain.disconnect();
      voices.push({ source, gain, when });
    }
  }
  return voices;
}

/** Rendered instrument sounds, reused between repeats, edits and passes. */
export class SoundCache {
  private map = new Map<string, AudioBuffer>();
  private bytes = 0;

  get(ctx: BaseAudioContext, hit: Hit, buffers: ReadonlyMap<string, AudioBuffer>): AudioBuffer | null {
    const sample = hit.sampleAssetId ? buffers.get(hit.sampleAssetId) : undefined;
    if (hit.sampleAssetId && !sample) return null;
    const key = `${ctx.sampleRate}|${hit.key}`;
    let buffer = this.map.get(key);
    if (buffer) return buffer;
    const channels = hit.render(ctx.sampleRate, sample && Array.from({ length: Math.min(2, sample.numberOfChannels) }, (_, i) => sample.getChannelData(i)));
    buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate: ctx.sampleRate });
    channels.forEach((c, i) => buffer!.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    this.bytes += buffer.length * buffer.numberOfChannels * 4;
    if (this.bytes > 400e6) { this.map.clear(); this.bytes = 0; }
    this.map.set(key, buffer);
    return buffer;
  }
}

export const hasPattern = (c: Clip) => c.patternId !== undefined;

export function patternHits(p: Project, from: number, to: number, chase: boolean): { track: Track; hit: Hit }[] {
  return p.tracks.flatMap((track) => track.clips.filter(hasPattern).flatMap((clip) => clipHits(p, track, clip, from, to, chase).map((hit) => ({ track, hit }))));
}

export interface PatternWindow {
  /** Project time that sounds at context time `at`. */
  from: number;
  at: number;
  /** One gain stage per clip, shared by all windows of a pass. */
  clipBus: Map<string, GainNode>;
}

/** Schedules pattern hits starting in [start, end); with `chase`, also those still sounding at `start`. */
export function schedulePatterns(
  ctx: BaseAudioContext, p: Project, buffers: ReadonlyMap<string, AudioBuffer>, cache: SoundCache,
  w: PatternWindow, start: number, end: number, chase: boolean, output: (trackId: string) => AudioNode,
): Voice[] {
  const voices: Voice[] = [];
  for (const { track, hit } of patternHits(p, start, end, chase)) {
    const buffer = cache.get(ctx, hit, buffers);
    if (!buffer) continue;
    const ideal = w.at + (hit.time - w.from);
    const earliest = Math.max(ctx.currentTime, w.at + (start - w.from));
    const when = Math.max(ideal, chase ? w.at : Math.min(ideal, earliest));
    const offset = when - ideal;
    if (offset >= buffer.duration) continue;
    let bus = w.clipBus.get(hit.clip.id);
    if (!bus) {
      bus = ctx.createGain();
      const x0 = Math.max(0, when - w.at + w.from - hit.clip.start);
      envelope(bus.gain, hit.clip, x0, hit.clip.duration, Math.max(0, w.at + (hit.clip.start + x0 - w.from)));
      bus.connect(output(track.id));
      w.clipBus.set(hit.clip.id, bus);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = hit.gain;
    let node: AudioNode = gain;
    if (hit.pan !== 0) node = gain.connect(new StereoPannerNode(ctx, { pan: hit.pan, channelCount: 2, channelCountMode: 'explicit' }));
    source.connect(gain);
    node.connect(bus);
    source.start(when, offset);
    if (hit.stopAt !== null) {
      const stop = w.at + (hit.stopAt - w.from);
      gain.gain.setValueAtTime(hit.gain, Math.max(when, stop - 0.004));
      gain.gain.linearRampToValueAtTime(0, Math.max(when + 0.001, stop));
      source.stop(Math.max(when + 0.001, stop));
    }
    source.onended = () => node.disconnect();
    voices.push({ source, gain, when });
  }
  return voices;
}
