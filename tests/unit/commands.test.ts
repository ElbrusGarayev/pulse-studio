import { describe, expect, it } from 'vitest';
import { applyCommand, createHistory, execute, redo, undo, type Command } from '../../packages/command-engine/src/index.ts';
import { barSeconds, createProject, formatBars, gridSeconds, parseProject, projectEnd, snapTime, type Project } from '../../packages/project-model/src/index.ts';

const asset = { id: 'a1', file: 'a1.wav', name: 'Song', duration: 60, sampleRate: 48000, channels: 2 };
function base(): Project {
  let p = createProject('Test');
  p = applyCommand(p, { type: 'SetProjectTempo', bpm: 120 });
  p = applyCommand(p, { type: 'AddAsset', asset });
  return applyCommand(p, { type: 'AddAudioClip', id: 'c1', trackId: p.tracks[0].id, assetId: 'a1', start: 0 });
}
const run = (p: Project, ...c: Command[]) => c.reduce(applyCommand, p);
/** [timeline start, source offset, length] of every clip on the first track. */
const layout = (p: Project) => p.tracks[0].clips.map((c) => [c.start, c.offset, c.duration]).sort((a, b) => a[0] - b[0]);

describe('musical time', () => {
  const p = { bpm: 120, timeSignature: { num: 4, den: 4 } };
  it('computes bars, grid and snapping', () => {
    expect(barSeconds(p)).toBe(2);
    expect(gridSeconds(p, '1/16')).toBe(0.125);
    expect(gridSeconds(p, '1/8T')).toBeCloseTo(1 / 6);
    expect(gridSeconds(p, 'off')).toBe(0);
    expect(snapTime(p, '1/4', 1.3)).toBe(1.5);
    expect(formatBars(p, 0)).toBe('1.1.1');
    expect(formatBars(p, 2.625)).toBe('2.2.2');
    expect(formatBars({ bpm: 120, timeSignature: { num: 6, den: 8 } }, 1.5)).toBe('2.1.1');
  });
});

describe('editing commands', () => {
  it('splits into two clips that read the source continuously, without mutating the input', () => {
    const p = base();
    const q = run(p, { type: 'SplitClips', clipIds: ['c1'], time: 10 });
    expect(layout(q)).toEqual([[0, 0, 10], [10, 10, 50]]);
    expect(layout(p)).toEqual([[0, 0, 60]]);
  });
  it('trims within the source material only', () => {
    let p = run(base(), { type: 'TrimClip', clipId: 'c1', edge: 'start', time: 4 });
    expect(layout(p)).toEqual([[4, 4, 56]]);
    p = run(p, { type: 'TrimClip', clipId: 'c1', edge: 'start', time: -5 }, { type: 'TrimClip', clipId: 'c1', edge: 'end', time: 999 });
    expect(layout(p)).toEqual([[0, 0, 60]]);
  });
  it('removes an introduction and closes the gap, moving markers', () => {
    const p = run(base(), { type: 'AddMarker', time: 20, name: 'Drop' }, { type: 'DeleteTime', start: 0, end: 8 });
    expect(layout(p)).toEqual([[0, 8, 52]]);
    expect(p.markers[0].time).toBe(12);
  });
  it('duplicates a section and pushes the rest back', () => {
    const p = run(base(), { type: 'DuplicateSection', start: 8, end: 16 });
    expect(layout(p)).toEqual([[0, 0, 8], [8, 8, 8], [16, 8, 8], [24, 16, 44]]);
    expect(projectEnd(p)).toBe(68);
  });
  it('inserts silence inside a clip', () => {
    expect(layout(run(base(), { type: 'InsertTime', start: 30, length: 4 }))).toEqual([[0, 0, 30], [34, 30, 30]]);
  });
  it('keeps fades inside the clip and crossfades overlaps', () => {
    let p = run(base(), { type: 'SetClip', clipId: 'c1', patch: { fadeIn: 100, fadeOut: 100 } });
    expect(p.tracks[0].clips[0].fadeIn + p.tracks[0].clips[0].fadeOut).toBeLessThanOrEqual(60);
    p = run(base(), { type: 'SplitClips', clipIds: ['c1'], time: 10 });
    const second = p.tracks[0].clips[1].id;
    p = run(p, { type: 'MoveClips', moves: [{ clipId: second, start: 9 }] }, { type: 'Crossfade', clipIds: ['c1', second] });
    expect(p.tracks[0].clips.map((c) => [c.fadeIn, c.fadeOut])).toEqual([[0, 1], [1, 0]]);
  });
  it('rejects nonsense instead of corrupting the project', () => {
    expect(() => run(base(), { type: 'SetProjectTempo', bpm: NaN })).toThrow();
    expect(() => run(base(), { type: 'MoveClips', moves: [{ clipId: 'nope', start: 0 }] })).toThrow();
    expect(() => run(base(), { type: 'Explode' } as unknown as Command)).toThrow();
  });
});

describe('history', () => {
  it('undoes and redoes, merging a continuous gesture into one step', () => {
    let h = createHistory(base());
    const id = h.present.tracks[0].id;
    for (const v of [-1, -2, -3]) h = execute(h, { type: 'SetTrack', trackId: id, patch: { volumeDb: v } }, 'vol');
    expect(h.past).toHaveLength(1);
    h = undo(h);
    expect(h.present.tracks[0].volumeDb).toBe(0);
    h = redo(h);
    expect(h.present.tracks[0].volumeDb).toBe(-3);
  });
});

describe('project files', () => {
  it('round-trips through validation', () => {
    const p = base();
    expect(parseProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });
  it('rejects damaged, newer and path-escaping files', () => {
    const p = JSON.parse(JSON.stringify(base()));
    expect(() => parseProject({ ...p, schemaVersion: 99 })).toThrow(/newer version/);
    expect(() => parseProject({ ...p, bpm: 'fast' })).toThrow(/bpm/);
    expect(() => parseProject({ ...p, assets: [{ ...asset, file: '../../etc/passwd' }] })).toThrow(/asset.file/);
  });
});
