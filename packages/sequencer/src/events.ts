/** Turns pattern clips into timed hits. Deterministic: the same project always yields the same hits. */
import { patternSeconds, type Clip, type DrumChannel, type DrumPattern, type NotePattern, type Project, type Track } from '../../project-model/src/index.ts';
import { hash, renderHit, renderNote, rng, type NoteSpec } from '../../instruments/src/index.ts';

export interface Hit {
  clip: Clip;
  /** Absolute project time, seconds. */
  time: number;
  /** Buffers with equal keys are identical. */
  key: string;
  render: (sampleRate: number, sample?: Float32Array[]) => Float32Array[];
  sampleAssetId: string | null;
  gain: number;
  pan: number;
  /** How long it can sound, for starting playback in the middle of it. */
  span: number;
  /** Hard stop (hat choke), absolute seconds. */
  stopAt: number | null;
}

const dbToGain = (db: number) => (db <= -90 ? 0 : 10 ** (db / 20));

export const channelSound = (c: DrumChannel) =>
  JSON.stringify([c.voice, c.sampleAssetId, c.pitch, c.attack, c.decay, c.sustain, c.release, c.filter, c.cutoff, c.drive, c.reverse, c.tone, c.body, c.punch, c.click, c.sub]);

function drumHits(p: Project, track: Track, clip: Clip, pat: DrumPattern, from: number, to: number): Hit[] {
  const step = 60 / p.bpm / 4;
  const zero = clip.start - clip.offset;
  const end = Math.min(to, clip.start + clip.duration);
  const channels = track.channels ?? [];
  const anySolo = channels.some((c) => c.solo);
  const hits: Hit[] = [];
  const chats: number[] = [];
  for (const c of channels) {
    const lane = pat.lanes[c.id];
    if (!lane || c.mute || (anySolo && !c.solo)) continue;
    const span = c.voice === 'fx' || c.voice === 'ride' || c.sampleAssetId ? 8 : 0;
    const key = channelSound(c);
    // One step of slack either side covers swing, microtiming and flam.
    for (let i = Math.max(0, Math.floor((from - span - zero) / step) - 1); zero + (i - 1) * step < end; i++) {
      const s = lane.steps[i % lane.length];
      if (!s) continue;
      if (s.p < 1 && rng(hash(`${pat.id}|${c.id}|${i}`))() >= s.p) continue;
      const base = zero + i * step + (i % 2 ? pat.swing * step : 0) + s.m * step;
      const add = (time: number, velocity: number) => {
        // A hit nudged just ahead of the clip start plays on the start.
        if (time < clip.start - step || time >= clip.start + clip.duration - 1e-6) return;
        const at = Math.max(clip.start, time);
        if (c.voice === 'chat') chats.push(at);
        if (at >= end - 1e-9 || at < from - span - 1e-9) return;
        hits.push({
          clip, time: at, key, sampleAssetId: c.sampleAssetId, pan: c.pan, span, stopAt: null,
          render: (sr, sample) => renderHit(c, sr, sample),
          gain: dbToGain(c.volumeDb) * velocity ** 1.5,
        });
      };
      for (let k = 0; k < s.r; k++) add(base + (k * step) / s.r, s.v * (1 - k * 0.12));
      if (s.flam) add(base - 0.028, s.v * 0.5);
    }
  }
  const open = new Set(channels.filter((c) => c.voice === 'ohat').map(channelSound));
  chats.sort((a, b) => a - b);
  for (const h of hits) if (open.has(h.key)) h.stopAt = chats.find((t) => t > h.time + 1e-6) ?? null;
  return hits;
}

function noteHits(p: Project, track: Track, clip: Clip, pat: NotePattern, from: number, to: number): Hit[] {
  const synth = track.synth!;
  const beat = 60 / p.bpm;
  const length = patternSeconds(p, pat);
  const zero = clip.start - clip.offset;
  const clipEnd = clip.start + clip.duration;
  const soundKey = JSON.stringify(synth);
  const tail = synth.release;
  const notes = [...pat.notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch).filter((n) => n.start < pat.length);
  const hits: Hit[] = [];
  const firstRep = Math.max(0, Math.floor((from - zero) / length) - 1 - Math.ceil((tail + 8) / length));
  for (let rep = firstRep; zero + rep * length < Math.min(to, clipEnd); rep++) {
    for (const [i, n] of notes.entries()) {
      const time = zero + rep * length + n.start * beat;
      if (time < clip.start - 1e-6 || time >= clipEnd - 1e-6 || time >= to - 1e-9) continue;
      let held = Math.min(n.length * beat, clipEnd - time);
      let glideFrom: number | null = null;
      if (synth.mono) {
        const next = notes[i + 1] ?? (notes[0] ? { ...notes[0], start: notes[0].start + pat.length } : null);
        if (next && next.start > n.start) {
          const gap = (next.start - n.start) * beat;
          // A slide ties into the following note.
          held = next.slide ? Math.min(gap, clipEnd - time) : Math.min(held, gap);
        }
        const prev = notes[i - 1] ?? (rep > 0 ? notes.at(-1) : undefined);
        const portamento = synth.engine !== 'acid' && synth.glide > 0;
        if (prev && (n.slide || portamento) && prev.pitch !== n.pitch) glideFrom = prev.pitch;
      }
      const span = held + tail;
      if (time + span <= from) continue;
      const spec: NoteSpec = { pitch: n.pitch, length: held, velocity: n.velocity, from: glideFrom };
      hits.push({
        clip, time, gain: 1, pan: 0, span, stopAt: null, sampleAssetId: null,
        key: `${soundKey}|${n.pitch}|${held.toFixed(5)}|${n.velocity}|${glideFrom}`,
        render: (sr) => renderNote(synth, spec, sr),
      });
    }
  }
  return hits;
}

/**
 * Hits of one pattern clip that start before `to` and either start at/after `from` or are still
 * sounding there (only when `chase` is set).
 */
export function clipHits(p: Project, track: Track, clip: Clip, from: number, to: number, chase: boolean): Hit[] {
  const pat = p.patterns.find((x) => x.id === clip.patternId);
  if (!pat || to <= clip.start || (!chase && from >= clip.start + clip.duration)) return [];
  const all = pat.type === 'drum' ? drumHits(p, track, clip, pat, from, to) : noteHits(p, track, clip, pat, from, to);
  return all.filter((h) => h.time < to - 1e-9 && (h.time >= from - 1e-9 || (chase && h.time + h.span > from)));
}
