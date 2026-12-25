/** Three original, fully editable demonstration arrangements, built with ordinary edit commands. */
import { applyCommand, type Command } from '../../command-engine/src/index.ts';
import { createProject, newId, type DrumChannel, type DrumPattern, type Effect, type Note, type Project, type SynthParams } from '../../project-model/src/index.ts';
import { drumChannel, synthPreset } from '../../instruments/src/index.ts';
import { createEffect } from './effects.ts';
import { parseLane, rhythmPattern, type Rhythm } from './generators.ts';
import { degree, note } from './theory.ts';

export interface Template { id: string; name: string; description: string; build: () => Project; }

class Builder {
  p: Project;
  bar: number;
  constructor(name: string, bpm: number, key: string) {
    this.p = { ...createProject(name), bpm, key, tracks: [] };
    this.bar = (4 * 60) / bpm;
  }
  run(...c: Command[]) { this.p = c.reduce(applyCommand, this.p); }
  effects(target: string, list: Effect[]) { for (const effect of list) this.run({ type: 'AddEffect', target, effect }); }
  drums(name: string, channels: DrumChannel[], volumeDb = 0, fx: Effect[] = []) {
    const id = newId();
    this.run({ type: 'CreateTrack', id, name, kind: 'drum', channels, volumeDb });
    this.effects(id, fx);
    return id;
  }
  synth(name: string, preset: string, volumeDb: number, patch: Partial<SynthParams> = {}, fx: Effect[] = []) {
    const id = newId();
    this.run({ type: 'CreateTrack', id, name, kind: 'synth', synth: { ...synthPreset(preset), ...patch }, volumeDb });
    this.effects(id, fx);
    return id;
  }
  rhythm(channels: DrumChannel[], name: string, lanes: Rhythm, bars = 1, swing = 0.05): DrumPattern {
    const pattern = rhythmPattern(channels, name, lanes, swing, bars * 16);
    this.run({ type: 'CreatePattern', pattern });
    return pattern;
  }
  notes(name: string, bars: number, notes: Note[]) {
    const id = newId();
    this.run({ type: 'CreatePattern', pattern: { id, type: 'notes', name, length: bars * 4, notes } });
    return { id };
  }
  /** Places a pattern over [first, first + bars) bars. */
  put(trackId: string, pattern: { id: string }, first: number, bars: number) {
    this.run({ type: 'AddPatternClip', trackId, patternId: pattern.id, start: first * this.bar, duration: bars * this.bar });
  }
  sections(list: [string, number][]) {
    let at = 0;
    const out: Record<string, { at: number; bars: number }> = {};
    for (const [name, bars] of list) {
      this.run({ type: 'AddMarker', time: at * this.bar, name });
      out[name] = { at, bars };
      at += bars;
    }
    this.run({ type: 'SetLoop', patch: { start: 0, end: 8 * this.bar } });
    return out;
  }
}

const kickOnly = () => [drumChannel('kick', { body: 0.42, punch: 0.55, sub: 0.6, drive: 0.3, volumeDb: -5 })];
const topKit = () => (['clap', 'snare', 'chat', 'ohat', 'ride', 'shaker', 'perc'] as const).map((v) => drumChannel(v, v === 'chat' ? { pan: -0.15 } : v === 'shaker' ? { pan: 0.25 } : v === 'perc' ? { pan: -0.3 } : {}));
const fxKit = () => [drumChannel('fx', { name: 'Riser', tone: 0.8, body: 0.85, volumeDb: -15 }), drumChannel('fx', { name: 'Impact', tone: 0.1, body: 0.5, volumeDb: -11 })];

/** Snare roll that doubles its rate towards the end of eight bars. */
function roll(b: Builder, kit: DrumChannel[]): DrumPattern {
  const pattern = b.rhythm(kit, 'Build roll', {}, 8, 0);
  const snare = kit.find((c) => c.voice === 'snare')!;
  const text = 'x...x...x...x...'.repeat(2) + 'x.x.x.x.x.x.x.x.'.repeat(2) + 'x.x.x.x.x.x.x.x.'.repeat(2) + 'xxxxxxxxxxxxxxxx' + 'xxxxxxxxrrrrrrrr';
  const lane = parseLane(text);
  lane.steps = lane.steps.map((s, i) => (s ? { ...s, v: 0.3 + (0.7 * i) / 128 } : null));
  b.run({ type: 'SetLane', patternId: pattern.id, channelId: snare.id, steps: lane.steps, length: 128 });
  return pattern;
}

/** One riser and one impact hit, laid out as eight-bar and one-bar patterns. */
function transitions(b: Builder, kit: DrumChannel[]) {
  const make = (name: string, channel: DrumChannel, bars: number) => {
    const pattern = b.rhythm([channel], name, {}, bars, 0);
    b.run({ type: 'SetStep', patternId: pattern.id, channelId: channel.id, index: 0, step: { v: 0.9, p: 1, m: 0, r: 1, flam: false } });
    return pattern;
  };
  // The riser voice lasts about 3.4 s, so it sits in the last two bars of the build.
  const riser = b.rhythm([kit[0]], 'Riser', {}, 8, 0);
  b.run({ type: 'SetStep', patternId: riser.id, channelId: kit[0].id, index: 96, step: { v: 0.9, p: 1, m: 0, r: 1, flam: false } });
  return { riser, impact: make('Impact', kit[1], 32) };
}

/** Bass notes on the off-beat sixteenths, following one scale degree per bar. */
function rolling(base: number, degrees: number[], steps = [1, 2, 3]): Note[] {
  return degrees.flatMap((d, bar) => [0, 1, 2, 3].flatMap((beat) => steps.map((k) => note(bar * 4 + beat + k / 4, 0.2, degree(base, 'Natural Minor', d), k === 2 ? 0.85 : 0.65))));
}
const rumble = (base: number) => [0, 1, 2, 3].map((beat) => note(beat + 0.25, 0.65, base, 0.7));
const pads = (base: number, degrees: number[], barsEach: number) =>
  degrees.flatMap((d, i) => [0, 2, 4].map((k) => note(i * barsEach * 4, barsEach * 4 - 0.25, degree(base, 'Natural Minor', d + k), 0.6)));
/** Sixteenth arpeggio over one chord per bar. */
const arp = (base: number, degrees: number[], shape: number[]) =>
  degrees.flatMap((d, bar) => Array.from({ length: 16 }, (_, i) => note(bar * 4 + i / 4, 0.2, degree(base, 'Natural Minor', d + shape[i % shape.length]), i % 4 === 0 ? 0.85 : 0.55)));
/** Melody from [beat, length, degree]. */
const line = (base: number, rows: [number, number, number][]) => rows.map(([t, len, d]) => note(t, len, degree(base, 'Natural Minor', d), 0.8));
const acidLine = (base: number, cells: string) =>
  cells.split(' ').flatMap((cell, i) => {
    if (cell === '.') return [];
    const slide = cell.endsWith('~'), accent = cell.startsWith('!');
    return [note(i / 4, 0.18, degree(base, 'Natural Minor', Number(cell.replace(/[~!]/g, ''))), accent ? 1 : 0.65, slide)];
  });

const reverb = (mix: number, decay = 2.5) => createEffect('reverb', { decay, tone: 5000 }, mix);
const delay = (mix: number, beats = 0.75, feedback = 0.4) => createEffect('delay', { beats, feedback, tone: 3500, pingpong: 1 }, mix);
const lowCut = (hz: number) => createEffect('eq', { lowCut: hz });

function darkMelodic(): Project {
  const b = new Builder('Dark Melodic Techno', 134, 'F minor');
  const F = 41; // F2
  const kickKit = kickOnly(), tops = topKit(), fx = fxKit();
  const kick = b.drums('Kick', kickKit);
  const perc = b.drums('Percussion', tops, -2, [lowCut(180), reverb(0.1, 1.4)]);
  const trans = b.drums('Transitions', fx, 0, [reverb(0.25)]);
  const bass = b.synth('Rolling Bass', 'Rolling Bass', -7, {}, [lowCut(35)]);
  const acid = b.synth('Acid', 'Acid Classic', -10, {}, [lowCut(120), delay(0.18)]);
  const arps = b.synth('Arp', 'Hypnotic Pluck', -5, {}, [lowCut(200), delay(0.25), reverb(0.2)]);
  const lead = b.synth('Lead', 'Wide Lead', -7, {}, [lowCut(220), delay(0.2, 1), reverb(0.3, 3.5)]);
  const pad = b.synth('Pad', 'Dark Pad', -5, {}, [lowCut(150), reverb(0.35, 4)]);

  const k = b.rhythm(kickKit, 'Four on floor', { kick: 'x...x...x...x...' });
  const light = b.rhythm(tops, 'Hats', { chat: '..o...o...o...o?', shaker: 'oooooooooooooooo' });
  const full = b.rhythm(tops, 'Full tops', { clap: '....x.......x...', chat: 'o..oo..oo..oo..o', ohat: '..x...x...x...x.', shaker: 'o.o.o.o.o.o.o.o.', perc: '.........o....o.' });
  const build = roll(b, tops), t = transitions(b, fx);
  const progression = [0, 0, 5, 5, 3, 3, 4, 4];
  const bassLine = b.notes('Bass', 8, rolling(F - 12, progression));
  const acidA = b.notes('Acid', 1, acidLine(F, '0 . 0 !7 . 0~ 2 . 0 . !4 0~ . 0 6 .'));
  const arpA = b.notes('Arp', 8, arp(F + 24, progression, [0, 2, 4, 7, 4, 2]));
  const theme = b.notes('Theme', 8, line(F + 24, [
    [0, 3, 4], [3, 1, 3], [4, 4, 2], [8, 3, 5], [11, 1, 4], [12, 4, 2], [16, 3, 7], [19, 1, 6], [20, 4, 5], [24, 2, 4], [26, 2, 5], [28, 4, 4],
  ]));
  const chords = b.notes('Chords', 8, pads(F + 12, [0, 5, 3, 4], 2));

  const s = b.sections([['Intro', 16], ['Groove', 32], ['Breakdown', 24], ['Build-up', 8], ['Drop', 48], ['Second Peak', 32], ['Climax', 16]]);
  for (const name of ['Intro', 'Groove', 'Drop', 'Second Peak', 'Climax']) {
    b.put(kick, k, s[name].at, s[name].bars);
    b.put(perc, name === 'Intro' ? light : full, s[name].at, s[name].bars);
  }
  b.put(bass, bassLine, 8, 40);
  b.put(bass, bassLine, s.Drop.at, 96);
  b.put(arps, arpA, s.Groove.at + 16, 16);
  b.put(pad, chords, s.Intro.at + 8, 8);
  b.put(pad, chords, s.Breakdown.at, 32);
  b.put(lead, theme, s.Breakdown.at + 8, 16);
  b.put(arps, arpA, s.Breakdown.at + 16, 16);
  b.put(perc, build, s['Build-up'].at, 8);
  b.put(trans, t.riser, s['Build-up'].at, 8);
  b.put(trans, t.impact, s.Drop.at, 1);
  b.put(trans, t.impact, s['Second Peak'].at, 1);
  b.put(acid, acidA, s.Drop.at, 96);
  b.put(arps, arpA, s.Drop.at + 16, 80);
  b.put(lead, theme, s.Drop.at + 32, 16);
  b.put(lead, theme, s['Second Peak'].at + 8, 40);
  b.put(pad, chords, s['Second Peak'].at, 48);
  b.run({ type: 'SetMasterVolume', volumeDb: -4 });
  return b.p;
}

function euphoricState(): Project {
  const b = new Builder('Euphoric State', 142, 'G minor');
  const G = 43; // G2
  const kickKit = kickOnly(), tops = topKit(), fx = fxKit();
  const kick = b.drums('Kick', kickKit);
  const perc = b.drums('Percussion', tops, -2, [lowCut(200), reverb(0.08, 1.2)]);
  const trans = b.drums('Transitions', fx, 0, [reverb(0.25)]);
  const bass = b.synth('Bouncy Bass', 'Rolling Bass', -7, { cutoff: 300, envDecay: 0.07 }, [lowCut(35)]);
  const acid = b.synth('Acid', 'Acid Square', -10, {}, [lowCut(150), delay(0.15)]);
  const stab = b.synth('Stabs', 'Rave Stab', -9, {}, [lowCut(220), reverb(0.2)]);
  const lead = b.synth('Lead', 'Wide Lead', -9, { release: 0.18 }, [lowCut(250), delay(0.22), reverb(0.2)]);

  const k = b.rhythm(kickKit, 'Four on floor', { kick: 'X...X...X...X...' });
  const intro = b.rhythm(tops, 'Intro tops', { chat: '..o...o...o...o.', perc: '...o..o....o..o.' }, 1, 0.08);
  const full = b.rhythm(tops, 'Peak tops', { clap: '....X.......X..o', chat: 'xo.oxo.?xo.oxo.r', ohat: '..x...x...x...x.', perc: '...x..o..x.....o', shaker: 'o.xoo.xoo.xoo.xo' }, 1, 0.1);
  const build = roll(b, tops), t = transitions(b, fx);
  const bassLine = b.notes('Bounce', 4, rolling(G - 12, [0, 0, 0, 0], [1, 2, 3]).map((n, i) => (i % 6 === 5 ? { ...n, pitch: n.pitch + 12 } : n)));
  const acidA = b.notes('Acid', 2, acidLine(G, '0 . !0 3~ . 0 . !7 0 . 2~ 0 . !4 . 6 0 . !0 7~ . 0 3 . !0 . 2~ !4 . 0 6 .'));
  const stabs = b.notes('Stabs', 4, [0, 0, 5, 6].flatMap((d, bar) => [0.5, 1.75, 2.5].flatMap((at) => [0, 2, 4].map((n) => note(bar * 4 + at, 0.3, degree(G + 24, 'Natural Minor', d + n), 0.8)))));
  const hook = b.notes('Hook', 8, line(G + 24, [
    [0, 0.5, 4], [0.75, 0.5, 4], [1.5, 1, 7], [3, 0.5, 6], [3.5, 0.5, 4], [4, 1.5, 2], [6, 1.5, 4], [8, 0.5, 5], [8.75, 0.5, 5], [9.5, 1, 9], [11, 0.5, 7], [11.5, 0.5, 5], [12, 3.5, 4],
    [16, 0.5, 4], [16.75, 0.5, 4], [17.5, 1, 7], [19, 0.5, 9], [19.5, 0.5, 11], [20, 1.5, 9], [22, 1.5, 7], [24, 1, 5], [25.5, 1, 6], [27, 1, 7], [28, 3.5, 7],
  ]));

  const s = b.sections([['Intro', 16], ['Groove', 32], ['Build-up', 8], ['First Peak', 40], ['Breakdown', 8], ['Second Peak', 48], ['Climax', 32]]);
  b.put(kick, k, 0, s.Breakdown.at);
  b.put(kick, k, s['Second Peak'].at, 80);
  b.put(perc, intro, 0, 16);
  b.put(perc, full, s.Groove.at, 32);
  b.put(bass, bassLine, 8, 40);
  b.put(acid, acidA, s.Groove.at + 16, 16);
  b.put(perc, build, s['Build-up'].at, 8);
  b.put(trans, t.riser, s['Build-up'].at, 8);
  b.put(trans, t.impact, s['First Peak'].at, 1);
  for (const [track, pattern] of [[perc, full], [bass, bassLine], [acid, acidA], [stab, stabs]] as const) {
    b.put(track, pattern, s['First Peak'].at, 40);
    b.put(track, pattern, s['Second Peak'].at, 80);
  }
  b.put(lead, hook, s['First Peak'].at + 16, 24);
  b.put(lead, hook, s.Breakdown.at, 8);
  b.put(trans, t.riser, s.Breakdown.at, 8);
  b.put(trans, t.impact, s['Second Peak'].at, 1);
  b.put(lead, hook, s['Second Peak'].at + 16, 32);
  b.put(trans, t.impact, s.Climax.at, 1);
  b.put(lead, hook, s.Climax.at, 32);
  b.run({ type: 'SetMasterVolume', volumeDb: -5 });
  return b.p;
}

function beyondTheVoid(): Project {
  const b = new Builder('Beyond the Void', 136, 'B minor');
  const B = 35; // B1
  const kickKit = kickOnly(), tops = topKit(), fx = fxKit();
  const kick = b.drums('Kick', kickKit);
  const perc = b.drums('Percussion', tops, -2, [lowCut(200), reverb(0.1, 1.6)]);
  const trans = b.drums('Transitions', fx, 0, [reverb(0.3, 3)]);
  const bass = b.synth('Driving Bass', 'Distorted Bass', -10, { drive: 0.6, cutoff: 420 }, [lowCut(35)]);
  const rumbleT = b.synth('Rumble', 'Rumble Bass', -13, {}, [createEffect('reverb', { decay: 1.2, tone: 900 }, 0.45), createEffect('filter', { mode: 0, cutoff: 180, resonance: 0.1 })]);
  const psy = b.synth('Psy Arp', 'Hypnotic Pluck', -7, { resonance: 0.55, envAmount: 2.6 }, [lowCut(220), delay(0.3), reverb(0.18)]);
  const haunt = b.synth('Haunting Melody', 'Glass Keys', -6, {}, [lowCut(300), delay(0.35, 1.5, 0.5), reverb(0.4, 4.5)]);
  const lead = b.synth('Climax Lead', 'Wide Lead', -9, {}, [lowCut(250), delay(0.22, 1), reverb(0.3, 3.5)]);
  const pad = b.synth('Void Pad', 'Cosmic Texture', -5, {}, [lowCut(250), reverb(0.3, 4)]);

  const k = b.rhythm(kickKit, 'Hard four', { kick: 'X...X...X...X...' });
  const drive = b.rhythm(tops, 'Drive tops', { chat: 'ooxoooxoooxoooxo', ohat: '..x...x...x...x.', perc: '...o..o....o..o.' });
  const full = b.rhythm(tops, 'Peak tops', { clap: '....x.......x...', chat: 'xoxoxoxoxoxoxoxr', ohat: '..X...X...X...X.', ride: '..o...o...o...o.', perc: '...x..o....x..o.' });
  const build = roll(b, tops), t = transitions(b, fx);
  const progression = [0, 0, 0, 0, 5, 5, 6, 6];
  const bassLine = b.notes('Drive', 8, rolling(B, progression));
  const rumbleLine = b.notes('Rumble', 1, rumble(B - 12));
  const psyA = b.notes('Psy arp', 8, arp(B + 24, progression, [0, 4, 7, 2, 4, 9, 7, 4, 2, 4, 0, 7]));
  const ghost = b.notes('Ghost', 8, line(B + 36, [[0, 2.5, 4], [3, 1, 5], [4, 3.5, 2], [8, 2.5, 4], [11, 1, 7], [12, 3.5, 6], [16, 2.5, 5], [19, 1, 4], [20, 3.5, 2], [24, 2, 3], [26, 2, 1], [28, 3.5, 0]]));
  const anthem = b.notes('Ascension', 8, line(B + 24, [
    [0, 1.5, 7], [1.5, 1.5, 9], [3, 1, 11], [4, 3, 9], [7, 1, 8], [8, 1.5, 7], [9.5, 1.5, 9], [11, 1, 11], [12, 4, 13],
    [16, 1.5, 12], [17.5, 1.5, 11], [19, 1, 9], [20, 3, 11], [23, 1, 9], [24, 2, 8], [26, 2, 9], [28, 4, 7],
  ]));
  const voidPad = b.notes('Void', 8, pads(B + 24, [0, 5, 3, 4], 2));

  const s = b.sections([['Ignition', 16], ['Groove', 32], ['Build-up', 8], ['Drop', 32], ['Tension', 8], ['First Peak', 32], ['Climax', 88]]);
  b.put(kick, k, 0, s.Tension.at);
  b.put(kick, k, s.Tension.at, 7);
  b.put(kick, k, s['First Peak'].at, 120);
  b.put(bass, bassLine, 0, s.Tension.at);
  b.put(bass, bassLine, s['First Peak'].at, 120);
  b.put(rumbleT, rumbleLine, 0, s.Tension.at);
  b.put(rumbleT, rumbleLine, s['First Peak'].at, 120);
  b.put(perc, drive, 0, 48);
  b.put(psy, psyA, 8, 40);
  b.put(perc, build, s['Build-up'].at, 8);
  b.put(trans, t.riser, s['Build-up'].at, 8);
  b.put(trans, t.impact, s.Drop.at, 1);
  b.put(perc, full, s.Drop.at, 32);
  b.put(psy, psyA, s.Drop.at, 32);
  b.put(haunt, ghost, s.Drop.at + 16, 16);
  b.put(pad, voidPad, s.Tension.at, 8);
  b.put(haunt, ghost, s.Tension.at, 8);
  b.put(trans, t.riser, s.Tension.at, 8);
  b.put(trans, t.impact, s['First Peak'].at, 1);
  b.put(perc, full, s['First Peak'].at, 120);
  b.put(psy, psyA, s['First Peak'].at, 120);
  b.put(haunt, ghost, s['First Peak'].at, 32);
  b.put(trans, t.impact, s.Climax.at, 1);
  b.put(pad, voidPad, s.Climax.at, 88);
  b.put(lead, anthem, s.Climax.at + 8, 80);
  b.put(haunt, ghost, s.Climax.at + 40, 48);
  b.run({ type: 'SetMasterVolume', volumeDb: -5 });
  return b.p;
}

export const TEMPLATES: Template[] = [
  { id: 'dark-melodic', name: 'Dark Melodic Techno', description: '134 BPM · F minor · rolling bass, acid, cinematic breakdown', build: darkMelodic },
  { id: 'euphoric-state', name: 'Euphoric State', description: '142 BPM · G minor · bouncy peak-time, two drops, short break', build: euphoricState },
  { id: 'beyond-the-void', name: 'Beyond the Void', description: '136 BPM · B minor · immediate drive, long emotional climax', build: beyondTheVoid },
];
