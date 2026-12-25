import { describe, expect, it } from 'vitest';
import { applyCommand, type Command } from '../../packages/command-engine/src/index.ts';
import { defaultKit, drumChannel, peakOf, renderHit, renderNote, SYNTH_PRESETS, synthPreset } from '../../packages/instruments/src/index.ts';
import { createProject, DRUM_VOICES, parseProject, projectEnd, type Project } from '../../packages/project-model/src/index.ts';
import {
  arpeggiate, chord, clipHits, generateAcid, generateBass, note, parseKey, quantize, readMidi, rhythmPattern, RHYTHM_PRESETS,
  snapToScale, step, TEMPLATES, writeMidi, type Hit,
  factoryPatterns, fromSaved, keyShift, NOTE_NAMES, parseSavedPattern, savedCategory, CATEGORIES,
} from '../../packages/sequencer/src/index.ts';

const run = (p: Project, ...c: Command[]) => c.reduce(applyCommand, p);
const SR = 48000;

function drumProject(lane: (ReturnType<typeof step> | null)[], swing = 0) {
  const kit = defaultKit();
  const pattern = rhythmPattern(kit, 'P', {}, swing);
  pattern.lanes[kit[0].id] = { steps: lane, length: lane.length };
  let p: Project = { ...createProject(), bpm: 120, tracks: [] };
  p = run(p, { type: 'CreateTrack', id: 't', kind: 'drum', channels: kit }, { type: 'CreatePattern', pattern }, { type: 'AddPatternClip', id: 'c', trackId: 't', patternId: pattern.id, start: 2, duration: 4 });
  return { p, kit, pattern };
}
const hitsOf = (p: Project, from = 0, to = 100, chase = false): Hit[] => p.tracks.flatMap((t) => t.clips.flatMap((c) => clipHits(p, t, c, from, to, chase)));
const times = (h: Hit[]) => h.map((x) => +x.time.toFixed(5)).sort((a, b) => a - b);

describe('drum sequencing', () => {
  it('places steps on the sixteenth grid and repeats the pattern across the clip', () => {
    const { p } = drumProject([step(), null, null, null, step(), null, null, null]);
    expect(times(hitsOf(p))).toEqual([2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5]);
  });
  it('applies swing, microtiming, ratchets and flams', () => {
    const { p } = drumProject([null, step(), null, null, step(0.8, { r: 3 }), null, null, null, step(0.8, { m: 0.4 }), null, step(0.8, { flam: true })], 0.5);
    const t = times(hitsOf(p, 2, 3.5));
    expect(t).toContain(2.1875); // odd step delayed by half a step
    expect(t.filter((x) => x >= 2.5 && x < 2.625)).toHaveLength(3);
    expect(t).toContain(3.05);
    expect(t).toContain(3.222);
  });
  it('wraps lanes of different lengths against each other (polyrhythm)', () => {
    const { p } = drumProject([step(), null, null]);
    expect(times(hitsOf(p, 2, 4)).slice(0, 4)).toEqual([2, 2.375, 2.75, 3.125]);
  });
  it('draws probability from a seed: partial, repeatable, and independent of how time is windowed', () => {
    const { p } = drumProject([step(0.8, { p: 0.5 }), step(0.8, { p: 0.5 })]);
    const all = times(hitsOf(p));
    expect(all.length).toBeGreaterThan(8);
    expect(all.length).toBeLessThan(28);
    expect(times(hitsOf(p))).toEqual(all);
    const windowed = [0, 1, 2, 3, 4, 5, 6].flatMap((s) => times(hitsOf(p, s, s + 1)));
    expect(windowed.sort((a, b) => a - b)).toEqual(all);
  });
  it('keeps pattern clips on their bars when the tempo changes', () => {
    const { p } = drumProject([step()]);
    const q = run(p, { type: 'SetProjectTempo', bpm: 150 });
    expect(q.tracks[0].clips[0].start).toBeCloseTo(1.6, 5);
    expect(q.tracks[0].clips[0].duration).toBeCloseTo(3.2, 5);
  });
  it('covers every voice and rhythm preset with audible, finite sound', () => {
    expect(defaultKit().map((c) => c.voice)).toEqual([...DRUM_VOICES]);
    for (const c of defaultKit()) {
      const [x] = renderHit(c, SR);
      expect(x.every(Number.isFinite), c.voice).toBe(true);
      expect(peakOf(x), c.voice).toBeGreaterThan(0.3);
      expect(peakOf(x), c.voice).toBeLessThanOrEqual(1);
      expect(Math.abs(x[x.length - 1]), c.voice).toBeLessThan(0.01);
    }
    expect(RHYTHM_PRESETS).toHaveLength(9);
  });
  it('channel settings change the sound', () => {
    const [kick] = defaultKit();
    const plain = renderHit(kick, SR)[0];
    expect(renderHit({ ...kick, pitch: 12 }, SR)[0].length).toBe(Math.floor(plain.length / 2));
    expect(renderHit({ ...kick, reverse: true }, SR)[0]).not.toEqual(plain);
    expect(peakOf(renderHit({ ...kick, filter: 'hp', cutoff: 2000, drive: 0 }, SR)[0])).toBeLessThan(peakOf(plain) / 2);
  });
});

describe('synthesizers', () => {
  it('every factory preset renders finite, audible, unclipped notes that end silently', () => {
    for (const s of SYNTH_PRESETS) {
      const [l, r] = renderNote(s, { pitch: s.engine === 'bass' ? 33 : 57, length: Math.max(0.5, s.attack), velocity: 1, from: null }, SR);
      for (const x of [l, r]) {
        expect(x.every(Number.isFinite), s.preset).toBe(true);
        expect(peakOf(x), s.preset).toBeGreaterThan(0.02);
        expect(peakOf(x), s.preset).toBeLessThan(1);
        expect(Math.abs(x[x.length - 1]), s.preset).toBeLessThan(0.002);
      }
    }
  });
  it('plays the requested pitch', () => {
    const [x] = renderNote({ ...synthPreset('Init'), wave1: 'sine', cutoff: 18000, envAmount: 0, resonance: 0, sustain: 1 }, { pitch: 69, length: 1, velocity: 0.8, from: null }, SR);
    let crossings = 0;
    for (let i = 4800; i < 4800 + SR / 2; i++) if (x[i - 1] < 0 && x[i] >= 0) crossings++;
    expect(crossings).toBeGreaterThanOrEqual(219);
    expect(crossings).toBeLessThanOrEqual(221);
  });
  it('mono synths cut overlapping notes and slide only where asked', () => {
    let p: Project = { ...createProject(), bpm: 120, tracks: [] };
    p = run(p, { type: 'CreateTrack', id: 't', kind: 'synth', synth: synthPreset('Acid Classic') },
      { type: 'CreatePattern', pattern: { id: 'n', type: 'notes', name: 'n', length: 4, notes: [note(0, 2, 40), note(1, 0.25, 43), note(2, 0.25, 45, 0.8, true)] } },
      { type: 'AddPatternClip', trackId: 't', patternId: 'n', start: 0 });
    const keys = hitsOf(p).map((h) => h.key.split('|').slice(1));
    expect(keys.map((k) => [k[0], Number(k[1]), k[3]])).toEqual([['40', 0.5, 'null'], ['43', 0.5, 'null'], ['45', 0.125, '43']]);
  });
});

describe('theory, generators and MIDI', () => {
  it('works in keys and scales', () => {
    expect(parseKey('B minor')).toEqual({ root: 11, scale: 'Natural Minor' });
    expect(snapToScale(61, 0, 'Major')).toBe(60);
    expect(chord(62, 0, 'Major')).toEqual([62, 65, 69]);
    expect(quantize([note(0.27, 1, 60)], 0.25)[0].start).toBe(0.25);
    expect(arpeggiate([note(0, 1, 60), note(0, 1, 64), note(0, 1, 67)], 0.25, 'up').map((n) => n.pitch)).toEqual([60, 64, 67, 60]);
    expect(arpeggiate([note(0, 0.25, 60), note(0, 0.25, 64), note(0, 0.25, 67)], 0.25, 'up').map((n) => n.pitch)).toEqual([60, 64, 67]);
  });
  it('generators are reproducible from a seed and stay in the scale', () => {
    const s = { base: 45, scale: 'Phrygian', length: 8, density: 0.7, accent: 0.3, slide: 0.2, randomness: 0.5, seed: 7 };
    const strip = (n: ReturnType<typeof generateAcid>) => n.map(({ id, ...rest }) => rest);
    expect(strip(generateAcid(s))).toEqual(strip(generateAcid(s)));
    expect(strip(generateAcid({ ...s, seed: 8 }))).not.toEqual(strip(generateAcid(s)));
    for (const n of [...generateAcid(s), ...generateBass(s)]) expect(snapToScale(n.pitch, 9, 'Phrygian')).toBe(n.pitch);
    expect(generateBass(s).every((n) => n.start % 1 !== 0)).toBe(true);
  });
  it('round-trips MIDI files', () => {
    const notes = [note(0, 0.5, 60, 1), note(0.5, 0.25, 64, 0.5), note(0.5, 1, 67)];
    const back = readMidi(writeMidi(notes, 136));
    expect(back.map((n) => [n.start, n.length, n.pitch])).toEqual([[0, 0.5, 60], [0.5, 0.25, 64], [0.5, 1, 67]]);
    expect(back[0].velocity).toBeCloseTo(1, 2);
    expect(() => readMidi(new TextEncoder().encode('nonsense'))).toThrow(/MIDI/);
  });
});

describe('schema and templates', () => {
  it('upgrades a Phase 1 project', () => {
    const old: any = JSON.parse(JSON.stringify(createProject('Old')));
    old.schemaVersion = 1;
    delete old.patterns;
    delete old.masterEffects;
    for (const t of old.tracks) { delete t.kind; delete t.effects; }
    const p = parseProject(old);
    expect([p.schemaVersion, p.tracks[0].kind, p.patterns]).toEqual([2, 'audio', []]);
  });
  it.each(TEMPLATES)('$name is a valid, editable, full-length arrangement', (t) => {
    const p = t.build();
    expect(() => parseProject(JSON.parse(JSON.stringify(p)))).not.toThrow();
    expect(projectEnd(p)).toBeGreaterThan(5 * 60);
    expect(projectEnd(p)).toBeLessThan(10 * 60);
    expect(p.tracks.length).toBeGreaterThanOrEqual(7);
    for (const tr of p.tracks) {
      expect(tr.clips.length, tr.name).toBeGreaterThan(0);
      const spans = tr.clips.map((c) => [c.start, c.start + c.duration]).sort((a, b) => a[0] - b[0]);
      // Overlapping clips on a track would double the sound.
      for (let i = 1; i < spans.length; i++) expect(spans[i][0], `${tr.name} overlap`).toBeGreaterThanOrEqual(spans[i - 1][1] - 1e-4);
    }
    // Something is already hitting in the first bar, and the track still hits in its last one.
    const bar = 240 / p.bpm;
    expect(hitsOf(p, 0, bar).length).toBeGreaterThan(0);
    expect(hitsOf(p, projectEnd(p) - bar, projectEnd(p)).length).toBeGreaterThan(0);
  });
});

describe('pattern library', () => {
  it('offers built-in patterns that all pass the file checks', () => {
    const all = factoryPatterns();
    expect(all.filter((x) => x.type === 'notes').length).toBeGreaterThan(5);
    expect(all.filter((x) => x.type === 'drum' && savedCategory(x) === 'Full beats')).toHaveLength(RHYTHM_PRESETS.length);
    // Every category has something to offer, and kicks are kicks.
    for (const c of CATEGORIES) expect(all.some((x) => savedCategory(x) === c), c).toBe(true);
    for (const x of all) if (x.type === 'drum' && savedCategory(x) === 'Kick') expect(x.lanes.map((l) => l.channel.voice)).toEqual(['kick']);
    expect(all.some((x) => x.name.startsWith('Ghost'))).toBe(true);
    for (const x of all) expect(() => parseSavedPattern(JSON.parse(JSON.stringify(x)))).not.toThrow();
  });

  it('moves a melody to the key of the project it goes into', () => {
    const ghost = factoryPatterns().find((x) => x.name.startsWith('Ghost'))!;
    if (ghost.type !== 'notes') throw new Error('expected a melody');
    const { pattern } = fromSaved(ghost, { key: `${NOTE_NAMES[(ghost.root + 2) % 12]} minor` });
    if (pattern.type !== 'notes') throw new Error('expected a melody');
    expect(pattern.notes.map((n) => n.pitch)).toEqual(ghost.notes.map((n) => n.pitch + 2));
    expect(keyShift(0, 11)).toBe(-1);
  });

  it('matches drum lanes to another kit and adds the channels it lacks', () => {
    const beat = factoryPatterns().find((x) => x.type === 'drum')!;
    if (beat.type !== 'drum') throw new Error('expected a beat');
    const kick = drumChannel('kick', { name: 'My kick' });
    const { pattern, added } = fromSaved(beat, { key: 'A minor', channels: [kick] });
    if (pattern.type !== 'drum') throw new Error('expected a beat');
    expect(pattern.lanes[kick.id].steps.some(Boolean)).toBe(true);
    expect(added).toHaveLength(beat.lanes.length - 1);
    expect(Object.keys(pattern.lanes)).toHaveLength(beat.lanes.length);
  });

  it('rejects damaged saved patterns', () => {
    expect(() => parseSavedPattern({ id: 'x', name: 'n', type: 'notes', length: 4, root: 0, notes: [{}], synth: {} })).toThrow();
    expect(() => parseSavedPattern({ id: 'x', name: 'n', type: 'other', length: 4 })).toThrow();
  });
});
