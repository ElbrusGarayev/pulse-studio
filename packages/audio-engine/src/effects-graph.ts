/** Web Audio realisations of the effect catalogue. Used by playback and export alike. */
import type { Effect } from '../../project-model/src/index.ts';
import { rng } from '../../instruments/src/index.ts';

/** DynamicsCompressorNode delays its output by its look-ahead. */
const COMPRESSOR_LATENCY = 0.006;

export interface FxNode {
  input: AudioNode;
  output: AudioNode;
  /** Applies new settings in place; false if the node has to be rebuilt. */
  update(e: Effect, bpm: number, time: number): boolean;
}

function impulse(ctx: BaseAudioContext, decay: number, tone: number): AudioBuffer {
  const n = Math.max(128, Math.round(decay * ctx.sampleRate));
  const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
  const k = 1 - Math.exp((-2 * Math.PI * tone) / ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    const r = rng(1009 + c);
    let low = 0, energy = 0;
    for (let i = 0; i < n; i++) {
      low += k * (r() * 2 - 1 - low);
      data[i] = low * Math.exp((-6.9 * i) / n) * Math.min(1, i / (0.01 * ctx.sampleRate));
      energy += data[i] * data[i];
    }
    const gain = 0.9 / Math.sqrt(energy || 1);
    for (let i = 0; i < n; i++) data[i] *= gain;
  }
  return buffer;
}

function curve(mode: number, drive: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(2049);
  const k = 1 + drive * 20;
  for (let i = 0; i < out.length; i++) {
    const x = (i / 1024) - 1;
    out[i] = mode === 0 ? Math.tanh(k * x) / Math.tanh(k)
      : mode === 1 ? (Math.tanh(k * (x + 0.15 * drive)) - Math.tanh(k * 0.15 * drive)) / Math.tanh(k * (1 + 0.15 * drive))
      : Math.max(-1, Math.min(1, x * k)) / Math.min(k, 1 + drive * 2);
  }
  return out;
}

export function createFx(ctx: BaseAudioContext, effect: Effect, bpm: number): FxNode {
  const input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
  const output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  dry.connect(output);
  wet.connect(output);
  const set = (param: AudioParam, value: number, time: number) => (time < 0 ? (param.value = value) : param.setTargetAtTime(value, time, 0.01));
  const mix = (e: Effect, time: number) => {
    set(dry.gain, e.bypass ? 1 : 1 - e.mix, time);
    set(wet.gain, e.bypass ? 0 : e.mix, time);
  };
  let apply: (e: Effect, bpm: number, time: number) => boolean;
  let drySource: AudioNode = input;

  if (effect.type === 'eq') {
    const [hp, low, mid, high, lp] = (['highpass', 'lowshelf', 'peaking', 'highshelf', 'lowpass'] as const).map((type) => new BiquadFilterNode(ctx, { type }));
    low.frequency.value = 110;
    high.frequency.value = 6000;
    input.connect(hp).connect(low).connect(mid).connect(high).connect(lp).connect(wet);
    apply = ({ params: q }, _b, t) => {
      // At the ends of their range the cuts are switched out entirely.
      hp.type = q.lowCut <= 20 ? 'allpass' : 'highpass';
      lp.type = q.highCut >= 20000 ? 'allpass' : 'lowpass';
      hp.Q.value = lp.Q.value = -3.01;
      set(hp.frequency, q.lowCut, t); set(lp.frequency, Math.min(q.highCut, ctx.sampleRate * 0.45), t);
      set(low.gain, q.lowGain, t); set(high.gain, q.highGain, t);
      set(mid.frequency, q.midFreq, t); set(mid.gain, q.midGain, t); set(mid.Q, q.midQ, t);
      return true;
    };
  } else if (effect.type === 'filter') {
    const a = ctx.createBiquadFilter(), b = ctx.createBiquadFilter();
    input.connect(a).connect(b).connect(wet);
    apply = ({ params: q }, _b, t) => {
      const type = (['lowpass', 'highpass', 'bandpass'] as const)[q.mode] ?? 'lowpass';
      for (const node of [a, b]) {
        node.type = type;
        set(node.frequency, Math.min(q.cutoff, ctx.sampleRate * 0.45), t);
      }
      // Low/high-pass Q is in dB in Web Audio; band-pass Q is linear.
      set(a.Q, type === 'bandpass' ? 0.7 + q.resonance * 12 : q.resonance * 18, t);
      set(b.Q, type === 'bandpass' ? 0.7 : -3.01, t);
      return true;
    };
  } else if (effect.type === 'compressor') {
    const comp = ctx.createDynamicsCompressor(), makeup = ctx.createGain(), align = new DelayNode(ctx, { delayTime: COMPRESSOR_LATENCY });
    input.connect(comp).connect(makeup).connect(wet);
    input.connect(align);
    drySource = align;
    comp.knee.value = 6;
    apply = ({ params: q }, _b, t) => {
      set(comp.threshold, q.threshold, t); set(comp.ratio, q.ratio, t); set(comp.attack, q.attack, t); set(comp.release, q.release, t);
      set(makeup.gain, 10 ** (q.makeup / 20), t);
      return true;
    };
  } else if (effect.type === 'saturator') {
    const shaper = new WaveShaperNode(ctx, { oversample: '2x' }), out = ctx.createGain();
    input.connect(shaper).connect(out).connect(wet);
    let built = '';
    apply = ({ params: q }, _b, t) => {
      if (built !== `${q.mode}|${q.drive}`) { built = `${q.mode}|${q.drive}`; shaper.curve = curve(q.mode, q.drive); }
      set(out.gain, 10 ** (q.output / 20), t);
      return true;
    };
  } else if (effect.type === 'delay') {
    const pingpong = effect.params.pingpong === 1;
    const delays = [ctx.createDelay(8), ctx.createDelay(8)];
    const feedback = ctx.createGain();
    const tone = new BiquadFilterNode(ctx, { type: 'lowpass', Q: -3.01 });
    if (pingpong) {
      // Mono into the left line, then left, right, left...
      const mono = new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit' });
      const merge = ctx.createChannelMerger(2);
      input.connect(mono).connect(delays[0]);
      delays[0].connect(merge, 0, 0);
      delays[0].connect(delays[1]);
      delays[1].connect(merge, 0, 1);
      delays[1].connect(tone).connect(feedback).connect(delays[0]);
      merge.connect(wet);
    } else {
      input.connect(delays[0]);
      delays[0].connect(wet);
      delays[0].connect(tone).connect(feedback).connect(delays[0]);
    }
    apply = ({ params: q }, tempo, t) => {
      if ((q.pingpong === 1) !== pingpong) return false;
      for (const d of delays) set(d.delayTime, Math.min(7.9, (q.beats * 60) / tempo), t);
      set(feedback.gain, Math.min(0.9, q.feedback), t);
      set(tone.frequency, Math.min(q.tone, ctx.sampleRate * 0.45), t);
      return true;
    };
  } else {
    const convolver = new ConvolverNode(ctx, { disableNormalization: true });
    input.connect(convolver).connect(wet);
    let built = '';
    apply = ({ params: q }) => {
      if (built !== `${q.decay}|${q.tone}`) { built = `${q.decay}|${q.tone}`; convolver.buffer = impulse(ctx, q.decay, q.tone); }
      return true;
    };
  }

  drySource.connect(dry);
  apply(effect, bpm, -1);
  mix(effect, -1);
  return { input, output, update: (e, tempo, time) => { if (!apply(e, tempo, time)) return false; mix(e, time); return true; } };
}

/** A series of effects between `input` and `output`, updated in place where possible. */
export class FxChain {
  private nodes: { id: string; type: string; fx: FxNode }[] = [];
  private input: AudioNode;
  private output: AudioNode;
  private ctx: BaseAudioContext;

  constructor(ctx: BaseAudioContext, input: AudioNode, output: AudioNode, effects: Effect[], bpm: number) {
    this.ctx = ctx;
    this.input = input;
    this.output = output;
    this.build(effects, bpm);
  }

  private build(effects: Effect[], bpm: number) {
    this.input.disconnect();
    for (const n of this.nodes) n.fx.output.disconnect();
    const old = new Map(this.nodes.map((n) => [n.id, n]));
    this.nodes = effects.map((e) => {
      const keep = old.get(e.id);
      // Keeping nodes across a reorder keeps their delay and reverb tails.
      if (keep && keep.type === e.type && keep.fx.update(e, bpm, this.ctx.currentTime)) return keep;
      return { id: e.id, type: e.type, fx: createFx(this.ctx, e, bpm) };
    });
    let last = this.input;
    for (const n of this.nodes) { last.connect(n.fx.input); last = n.fx.output; }
    last.connect(this.output);
  }

  update(effects: Effect[], bpm: number) {
    const same = effects.length === this.nodes.length && effects.every((e, i) => this.nodes[i].id === e.id);
    if (!same || !effects.every((e, i) => this.nodes[i].fx.update(e, bpm, this.ctx.currentTime))) this.build(effects, bpm);
  }
}
