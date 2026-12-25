/** Realtime transport. All musical timing comes from AudioContext.currentTime. */
import { barSeconds, beatSeconds, type Project } from '../../project-model/src/index.ts';
import { addTrack, createMix, dbToGain, patternHits, scheduleAudio, schedulePatterns, SoundCache, trackGain, type Mix, type Voice } from './schedule.ts';
import type { Hit } from '../../sequencer/src/events.ts';

const LOOKAHEAD = 1.5;
const RAMP = 0.008;

/** One pass over a stretch of the project; pattern hits are filled in window by window up to `cursor`. */
interface Segment { at: number; from: number; to: number; cursor: number; chased: boolean; clipBus: Map<string, GainNode>; }
interface Run { bus: Map<string, GainNode>; voices: Voice[]; hits: Voice[]; clicks: OscillatorNode[]; segments: Segment[]; }

export interface Meter { peak: number; rms: number; }

export class AudioEngine {
  readonly ctx: AudioContext;
  private mix!: Mix;
  private output: GainNode;
  private analysers = new Map<string, AnalyserNode[]>();
  private run: Run | null = null;
  private project: Project;
  private stoppedAt = 0;
  private scratch = new Float32Array(2048);
  private wake: Worker | null;
  metronome = false;
  private cache = new SoundCache();
  buffers: ReadonlyMap<string, AudioBuffer>;

  constructor(project: Project, buffers: ReadonlyMap<string, AudioBuffer>, opts: { wake?: Worker; silent?: boolean } = {}) {
    this.project = project;
    this.buffers = buffers;
    this.ctx = new AudioContext({ sampleRate: project.sampleRate, latencyHint: 'interactive' });
    this.output = this.ctx.createGain();
    // `silent` keeps automated tests from playing through the user's speakers.
    this.output.gain.value = opts.silent ? 0 : 1;
    this.output.connect(this.ctx.destination);
    this.wake = opts.wake ?? null;
    if (this.wake) this.wake.onmessage = () => this.pump();
    this.rebuild();
  }

  get playing() { return this.run !== null; }
  /** Node carrying the finished master signal. */
  get masterNode(): AudioNode { return this.mix.master; }

  private rebuild() {
    this.mix?.master.disconnect();
    this.analysers.clear();
    this.mix = createMix(this.ctx, this.project, this.output);
    this.tap('master', this.mix.master);
    for (const [id, n] of this.mix.tracks) this.tap(id, n.panner);
  }

  private tap(id: string, node: AudioNode) {
    const split = this.ctx.createChannelSplitter(2);
    node.connect(split);
    this.analysers.set(id, [0, 1].map((c) => {
      const a = this.ctx.createAnalyser();
      a.fftSize = 2048;
      split.connect(a, c);
      return a;
    }));
  }

  meter(id: string): [Meter, Meter] {
    const pair = this.analysers.get(id);
    return [0, 1].map((c) => {
      if (!pair) return { peak: 0, rms: 0 };
      pair[c].getFloatTimeDomainData(this.scratch);
      let peak = 0, sum = 0;
      for (const x of this.scratch) { peak = Math.max(peak, Math.abs(x)); sum += x * x; }
      return { peak, rms: Math.sqrt(sum / this.scratch.length) };
    }) as [Meter, Meter];
  }

  /** Call after every project change. Mixer moves glide; clip edits reschedule; pattern edits are seamless. */
  update(next: Project) {
    const prev = this.project;
    this.project = next;
    const sameTracks = prev.tracks.length === next.tracks.length && next.tracks.every((t) => this.mix.tracks.has(t.id));
    if (!sameTracks) {
      for (const t of next.tracks) if (!this.mix.tracks.has(t.id)) this.tap(t.id, addTrack(this.ctx, next, this.mix, t).panner);
    }
    const now = this.ctx.currentTime;
    this.mix.master.gain.setTargetAtTime(dbToGain(next.masterVolumeDb), now, RAMP);
    this.mix.chain.update(next.masterEffects, next.bpm);
    for (const t of next.tracks) {
      const n = this.mix.tracks.get(t.id)!;
      n.fader.gain.setTargetAtTime(trackGain(next, t), now, RAMP);
      n.panner.pan.setTargetAtTime(t.pan, now, RAMP);
      n.chain.update(t.effects, next.bpm);
    }
    if (!this.run) return;
    const audio = (p: Project) => JSON.stringify(p.tracks.map((t) => [t.id, t.clips.filter((c) => c.assetId)]));
    const music = (p: Project) => JSON.stringify([p.bpm, p.patterns, p.tracks.map((t) => [t.id, t.clips.filter((c) => c.patternId), t.channels, t.synth])]);
    const clipsMoved = prev.tracks !== next.tracks && audio(prev) !== audio(next);
    if (!sameTracks || clipsMoved || prev.loop !== next.loop) this.start(this.position());
    else if ((prev.tracks !== next.tracks || prev.patterns !== next.patterns || prev.bpm !== next.bpm) && music(prev) !== music(next)) this.refill();
  }

  /** Decoded audio arrived after playback had started. */
  refresh() { if (this.run) this.start(this.position()); }

  /** Replaces the pattern hits that have not sounded yet; whatever is ringing keeps ringing. */
  private refill() {
    const run = this.run!;
    const t = this.ctx.currentTime + 0.03;
    for (const v of run.hits) if (v.when >= t) v.source.stop();
    run.hits = run.hits.filter((v) => v.when < t);
    for (const seg of run.segments) {
      seg.cursor = Math.min(seg.to, Math.max(seg.from, seg.from + (t - seg.at)));
      seg.chased = seg.cursor > seg.from;
      seg.clipBus = new Map();
    }
    this.pump();
  }

  async play() {
    if (this.run) return;
    await this.ctx.resume();
    this.start(this.stoppedAt);
  }

  private start(from: number) {
    this.halt();
    const bus = new Map<string, GainNode>();
    for (const [id, n] of this.mix.tracks) {
      const g = this.ctx.createGain();
      g.connect(n.input);
      bus.set(id, g);
    }
    const loop = this.project.loop;
    const to = loop.enabled && from < loop.end ? loop.end : Number.POSITIVE_INFINITY;
    // Synthesize the opening sounds before fixing the start time, so none of them is late.
    for (const { hit } of patternHits(this.project, from, Math.min(to, from + LOOKAHEAD), true)) this.cache.get(this.ctx, hit, this.buffers);
    // A short, fixed delay so the first events are never scheduled in the past.
    const at = this.ctx.currentTime + 0.02;
    this.run = { bus, voices: [], hits: [], clicks: [], segments: [] };
    this.addSegment(at, from, to);
    this.wake?.postMessage('start');
    this.pump();
  }

  private addSegment(at: number, from: number, to: number) {
    const run = this.run!;
    run.segments.push({ at, from, to, cursor: from, chased: false, clipBus: new Map() });
    const end = Number.isFinite(to) ? to : Math.max(from, ...this.project.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
    run.voices.push(...scheduleAudio(this.ctx, this.project, this.buffers, from, end, at, (id) => run.bus.get(id)!));
  }

  private fill(now: number) {
    const run = this.run!;
    for (const seg of run.segments) {
      const end = Math.min(seg.to, seg.from + (now + LOOKAHEAD - seg.at));
      if (end <= seg.cursor + 1e-9) continue;
      run.hits.push(...schedulePatterns(this.ctx, this.project, this.buffers, this.cache, seg, seg.cursor, end, !seg.chased, (id) => run.bus.get(id)!));
      seg.cursor = end;
      seg.chased = true;
    }
  }

  /** Plays one note or drum hit through a track, for auditioning. */
  audition(trackId: string, hit: Hit) {
    const n = this.mix.tracks.get(trackId);
    const buffer = n && this.cache.get(this.ctx, hit, this.buffers);
    if (!n || !buffer) return;
    void this.ctx.resume();
    const source = this.ctx.createBufferSource(), gain = this.ctx.createGain();
    source.buffer = buffer;
    gain.gain.value = hit.gain;
    source.connect(gain).connect(n.input);
    source.start();
    source.onended = () => gain.disconnect();
  }

  private clickedUntil = 0;

  private pump() {
    const run = this.run;
    if (!run) return;
    const now = this.ctx.currentTime;
    const loop = this.project.loop;
    let last = run.segments.at(-1)!;
    while (Number.isFinite(last.to) && last.at + (last.to - last.from) < now + LOOKAHEAD) {
      this.addSegment(last.at + (last.to - last.from), loop.start, loop.end);
      last = run.segments.at(-1)!;
    }
    this.fill(now);
    while (run.segments.length > 1 && run.segments[1].at < now) run.segments.shift();
    if (run.voices.length > 4000) run.voices.splice(0, 2000);
    if (run.hits.length > 4000) run.hits.splice(0, 2000);
    if (this.metronome) this.clicks(now);
  }

  private clicks(now: number) {
    const run = this.run!;
    const beat = beatSeconds(this.project), bar = barSeconds(this.project);
    const horizon = now + LOOKAHEAD;
    const after = Math.max(now, this.clickedUntil);
    for (const seg of run.segments) {
      const segEnd = seg.at + (seg.to - seg.from);
      for (let i = Math.ceil(seg.from / beat - 1e-6); ; i++) {
        const t = i * beat;
        const when = seg.at + (t - seg.from);
        if (t >= seg.to - 1e-6 || when >= Math.min(horizon, segEnd)) break;
        if (when < after - 1e-6) continue;
        const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
        osc.frequency.value = Math.abs(t / bar - Math.round(t / bar)) < 1e-6 ? 1600 : 1000;
        g.gain.setValueAtTime(0.25, when);
        g.gain.exponentialRampToValueAtTime(0.001, when + 0.04);
        osc.connect(g).connect(this.output);
        osc.start(when);
        osc.stop(when + 0.05);
        run.clicks.push(osc);
      }
    }
    this.clickedUntil = horizon;
    if (run.clicks.length > 200) run.clicks.splice(0, 100);
  }

  setMetronome(on: boolean) {
    this.metronome = on;
    this.clickedUntil = 0;
    if (!on) for (const o of this.run?.clicks ?? []) o.stop();
    else this.pump();
  }

  private halt() {
    const run = this.run;
    if (!run) return;
    this.run = null;
    this.clickedUntil = 0;
    this.wake?.postMessage('stop');
    const now = this.ctx.currentTime;
    for (const g of run.bus.values()) { g.gain.setValueAtTime(1, now); g.gain.linearRampToValueAtTime(0, now + RAMP); }
    for (const v of [...run.voices, ...run.hits]) v.source.stop(now + RAMP);
    for (const o of run.clicks) o.stop(now);
    setTimeout(() => run.bus.forEach((g) => g.disconnect()), 100);
  }

  /** Project time currently leaving the scheduler. */
  position(): number {
    const run = this.run;
    if (!run) return this.stoppedAt;
    const now = this.ctx.currentTime;
    let seg = run.segments[0];
    for (const s of run.segments) if (s.at <= now) seg = s;
    return seg.from + Math.max(0, now - seg.at);
  }

  pause() {
    if (!this.run) return;
    this.stoppedAt = this.position();
    this.halt();
  }

  stop() {
    const wasPlaying = this.playing;
    this.halt();
    const loop = this.project.loop;
    this.stoppedAt = wasPlaying && loop.enabled ? loop.start : 0;
  }

  seek(t: number) {
    this.stoppedAt = Math.max(0, t);
    if (this.run) this.start(this.stoppedAt);
  }

  async close() {
    this.halt();
    this.wake?.terminate();
    await this.ctx.close();
  }
}
