/** Synthesized drum voices. Noise-based hats and cymbals: no metallic square-wave clusters. */
import { DRUM_VOICES, newId, type DrumChannel, type DrumVoice } from '../../project-model/src/index.ts';
import { biquad, clamp, declick, hash, rng, saturate, scaleTo } from './dsp.ts';

export const VOICE_NAMES: Record<DrumVoice, string> = {
  kick: 'Kick', clap: 'Clap', snare: 'Snare', chat: 'Closed Hat', ohat: 'Open Hat', ride: 'Ride', tom: 'Tom', shaker: 'Shaker', perc: 'Perc', fx: 'FX',
};
const LEVEL: Record<DrumVoice, number> = { kick: -3, clap: -10, snare: -11, chat: -14, ohat: -15, ride: -18, tom: -10, shaker: -18, perc: -14, fx: -14 };

export function drumChannel(voice: DrumVoice, patch: Partial<DrumChannel> = {}): DrumChannel {
  return {
    id: newId(), name: VOICE_NAMES[voice], voice, sampleAssetId: null, volumeDb: LEVEL[voice], pan: 0, pitch: 0,
    attack: 0, decay: 0.2, sustain: 1, release: 0.01, filter: 'off', cutoff: 8000, drive: voice === 'kick' ? 0.25 : 0,
    reverse: false, mute: false, solo: false, tone: 0.5, body: 0.5, punch: 0.5, click: 0.4, sub: 0.5, ...patch,
  };
}
export const defaultKit = () => DRUM_VOICES.map((v) => drumChannel(v));

/** Synthesis only; channel processing (ADSR, filter, pitch, drive) is applied in renderHit. */
export function synthDrum(c: Pick<DrumChannel, 'voice' | 'tone' | 'body' | 'punch' | 'click' | 'sub'>, sr: number): Float32Array {
  const noise = rng(hash(c.voice));
  const white = () => noise() * 2 - 1;
  const make = (seconds: number, f: (t: number, i: number) => number) => {
    const out = new Float32Array(Math.max(32, Math.round(seconds * sr)));
    for (let i = 0; i < out.length; i++) out[i] = f(i / sr, i);
    return out;
  };
  const exp = (t: number, seconds: number) => Math.exp((-6.9 * t) / seconds);
  const mix = (a: Float32Array, b: Float32Array, gain = 1) => { for (let i = 0; i < a.length && i < b.length; i++) a[i] += b[i] * gain; return a; };

  switch (c.voice) {
    case 'kick': {
      const base = 38 + c.tone * 30, amount = 60 + c.punch * 220, seconds = 0.18 + c.body * 0.7;
      let phase = 0;
      const tone = make(seconds, (t) => {
        phase += (2 * Math.PI * (base + amount * Math.exp(-t / 0.022) + 30 * Math.exp(-t / 0.09))) / sr;
        return Math.sin(phase) * exp(t, seconds * (1 + c.sub * 0.6));
      });
      saturate(tone, c.click * 0.15);
      const click = biquad(make(0.006, (t) => white() * exp(t, 0.006)), 'hp', 1800, 0.7, sr);
      return declick(scaleTo(mix(tone, click, c.click * 0.6), 0.95), sr, 0.0002, 0.012);
    }
    case 'snare': {
      const seconds = 0.12 + c.body * 0.3;
      const rattle = biquad(make(seconds, (t) => white() * exp(t, seconds)), 'hp', 900 + c.tone * 2500, 0.8, sr);
      let phase = 0;
      const drum = make(seconds, (t) => { phase += (2 * Math.PI * (175 + 90 * c.punch * Math.exp(-t / 0.02))) / sr; return Math.sin(phase) * exp(t, 0.11); });
      return declick(scaleTo(mix(rattle, drum, 0.8), 0.9), sr);
    }
    case 'clap': {
      const seconds = 0.14 + c.body * 0.35;
      const bursts = [0, 0.009, 0.018, 0.028];
      const out = make(seconds, (t) => {
        let e = 0;
        for (const [k, at] of bursts.entries()) if (t >= at) e = Math.max(e, exp(t - at, k === 3 ? seconds - at : 0.012));
        return white() * e;
      });
      return declick(scaleTo(biquad(biquad(out, 'bp', 900 + c.tone * 1400, 0.9, sr), 'hp', 500, 0.7, sr), 0.9), sr);
    }
    case 'chat':
    case 'ohat': {
      const seconds = c.voice === 'chat' ? 0.025 + c.body * 0.07 : 0.15 + c.body * 0.5;
      const out = make(seconds, (t) => white() * exp(t, seconds));
      biquad(out, 'hp', 6000 + c.tone * 4000, 0.8, sr);
      return declick(scaleTo(biquad(out, 'lp', 15000, 0.7, sr), 0.8), sr);
    }
    case 'ride': {
      const seconds = 0.5 + c.body * 1.2;
      const out = make(seconds, (t) => white() * (0.35 * exp(t, 0.09) + exp(t, seconds)) * (0.85 + 0.15 * Math.sin(2 * Math.PI * 7.3 * t)));
      return declick(scaleTo(biquad(biquad(out, 'bp', 6500 + c.tone * 4000, 0.9, sr), 'hp', 4500, 0.7, sr), 0.7), sr);
    }
    case 'tom': {
      const f = 70 + c.tone * 110, seconds = 0.15 + c.body * 0.5;
      let phase = 0;
      return declick(scaleTo(make(seconds, (t) => { phase += (2 * Math.PI * f * (1 + c.punch * 0.8 * Math.exp(-t / 0.03))) / sr; return Math.sin(phase) * exp(t, seconds) + white() * 0.08 * exp(t, 0.02); }), 0.9), sr);
    }
    case 'shaker': {
      const seconds = 0.05 + c.body * 0.12;
      const out = make(seconds, (t) => white() * Math.min(1, t / (seconds * 0.35)) * exp(t, seconds));
      return declick(scaleTo(biquad(biquad(out, 'bp', 5000 + c.tone * 4000, 1.4, sr), 'hp', 3000, 0.7, sr), 0.7), sr);
    }
    case 'perc': {
      const f = 250 + c.tone * 700, seconds = 0.04 + c.body * 0.2;
      let phase = 0;
      return declick(scaleTo(make(seconds, (t) => { phase += (2 * Math.PI * f * (1 + c.punch * Math.exp(-t / 0.008))) / sr; return (Math.sin(phase) + 0.25 * white() * exp(t, 0.01)) * exp(t, seconds); }), 0.85), sr);
    }
    case 'fx': {
      // tone below the middle: impact; above: rising noise sweep.
      const seconds = 0.8 + c.body * 3;
      if (c.tone < 0.5) {
        let phase = 0;
        const boom = make(seconds, (t) => { phase += (2 * Math.PI * (34 + 60 * Math.exp(-t / 0.15))) / sr; return Math.sin(phase) * exp(t, seconds) + white() * 0.5 * exp(t, seconds * 0.4); });
        return declick(scaleTo(biquad(boom, 'lp', 2500, 0.7, sr), 0.9), sr);
      }
      let low = 0, band = 0;
      return declick(scaleTo(make(seconds, (t) => {
        const f = 2 * Math.sin((Math.PI * Math.min(sr / 6, 300 * 2 ** ((t / seconds) * 4.6))) / sr);
        low += f * band;
        const high = white() - low - 0.3 * band;
        band += f * high;
        return band * (t / seconds) ** 2;
      }), 0.8), sr, 0.01, 0.01);
    }
  }
}

/** One hit: source (synth or sample) through the channel's pitch, envelope, filter and drive. */
export function renderHit(c: DrumChannel, sr: number, sample?: Float32Array[]): Float32Array[] {
  const source = sample?.length ? sample : [synthDrum(c, sr)];
  const ratio = 2 ** (c.pitch / 12);
  return source.map((ch) => {
    const n = Math.max(1, Math.floor(ch.length / ratio));
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const at = i * ratio, j = Math.floor(at), f = at - j;
      out[i] = ch[j] * (1 - f) + (ch[j + 1] ?? 0) * f;
    }
    if (c.reverse) out.reverse();
    const seconds = n / sr;
    if (c.attack > 0 || c.sustain < 1 || c.release > 0) {
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let e = c.attack > 0 ? Math.min(1, t / c.attack) : 1;
        if (c.sustain < 1) e *= c.sustain + (1 - c.sustain) * Math.exp((-4.6 * Math.max(0, t - c.attack)) / Math.max(0.005, c.decay));
        if (c.release > 0) e *= clamp((seconds - t) / c.release, 0, 1);
        out[i] *= e;
      }
    }
    if (c.filter !== 'off') biquad(out, c.filter, c.cutoff, 0.8, sr);
    return saturate(out, c.drive);
  });
}
