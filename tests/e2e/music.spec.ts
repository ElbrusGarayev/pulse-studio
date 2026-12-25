import { expect, test, type Page } from '@playwright/test';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { maxDifference, readWav } from '../helpers/audio.ts';
import { answerOpen, answerSave, clips, exportTo, launch, makeWav, ready, tempDir } from './helpers.ts';

const SHOTS = process.env.PULSE_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const present = (page: Page) => page.evaluate(() => (window as any).__pulse.store.getState().history.present);
const rms = (x: ArrayLike<number>) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / x.length); };
const peak = (x: ArrayLike<number>) => { let p = 0; for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i])); return p; };

test('make a track from scratch: drums, synth notes, effects, save, export', async () => {
  const dir = await tempDir();
  const { app, page, errors } = await launch(dir);
  await ready(page);

  await page.getByTestId('add-drums').click();
  await expect(page.getByTestId('drum-sequencer')).toBeVisible();
  let p = await present(page);
  expect(p.patterns).toHaveLength(1);
  expect(await clips(page)).toHaveLength(1);

  // Step editing: toggle on and off, velocity popover, rhythm preset, long pattern.
  const step = page.getByRole('button', { name: 'Ride step 3', exact: true });
  await step.click();
  await expect(step).toHaveAttribute('aria-pressed', 'true');
  await step.click();
  await expect(step).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('rhythm-preset').selectOption('Peak-Time Techno');
  await page.getByRole('button', { name: 'Kick step 1', exact: true }).click({ button: 'right' });
  await page.getByTestId('step-popover').getByLabel('Probability').fill('1');
  await page.mouse.click(5, 5);
  await page.getByTestId('pattern-length').selectOption('32');
  await page.getByTestId('pattern-length').selectOption('16');
  await shot(page, 'drums');

  await page.getByTestId('add-synth').selectOption('Rolling Bass');
  await expect(page.getByTestId('piano-roll')).toBeVisible();
  await page.getByTestId('generate-notes').click();
  p = await present(page);
  const bass = p.patterns.find((x: any) => x.type === 'notes');
  expect(bass.notes.length).toBeGreaterThan(4);

  // Draw a note with the mouse, then undo it.
  await page.getByTestId('add-synth').selectOption('Hypnotic Pluck');
  const canvas = page.getByTestId('notes-canvas');
  const box = (await page.getByTestId('piano-roll').boundingBox())!;
  const cv = (await canvas.boundingBox())!;
  await page.mouse.click(cv.x + 120, box.y + box.height / 2);
  const count = async () => (await present(page)).patterns.at(-1).notes.length;
  expect(await count()).toBe(1);
  await page.keyboard.press('Meta+a');
  await page.keyboard.press('ArrowUp');
  await page.getByTestId('piano-roll').getByRole('button', { name: 'Duplicate', exact: true }).click();
  expect(await count()).toBe(2);
  await shot(page, 'piano');

  // MIDI out and back in.
  const midi = path.join(dir, 'line.mid');
  await answerSave(app, midi);
  await page.getByTestId('midi-export').click();
  await expect.poll(async () => (await readFile(midi).catch(() => Buffer.alloc(0))).subarray(0, 4).toString()).toBe('MThd');
  await answerOpen(app, [midi]);
  await page.getByTestId('midi-import').click();
  await expect.poll(count).toBe(2);

  // Effects on the track and on the master.
  await page.getByTestId('tab-effects').click();
  for (const type of ['eq', 'delay', 'reverb']) await page.getByTestId('add-effect').selectOption(type);
  await expect(page.getByTestId('effect')).toHaveCount(3);
  await page.getByRole('button', { name: 'Master', exact: true }).click();
  await page.getByTestId('add-effect').selectOption('compressor');
  await page.getByTestId('add-effect').selectOption('saturator');
  await shot(page, 'effects');

  await page.getByTestId('tab-instrument').click();
  await page.getByTestId('synth-preset').selectOption('Acid Classic');
  await shot(page, 'synth');

  // Play, and edit while playing: the transport must keep running and meters must move.
  await page.getByTestId('play').click();
  await expect.poll(() => page.locator('[data-meter="master"]').first().getAttribute('data-peak').then(Number), { timeout: 20_000 }).toBeGreaterThan(0.05);
  const before = await page.evaluate(() => (window as any).__pulse.engine.position());
  await page.getByTestId('tab-drums').click();
  await page.getByTestId('lane-kick').click({ position: { x: 5, y: 5 } });
  await page.getByRole('button', { name: 'Closed Hat step 2', exact: true }).click();
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as any).__pulse.engine.position())).toBeGreaterThan(before + 0.3);
  await page.getByTestId('stop').click();

  const out = path.join(dir, 'scratch.wav');
  await exportTo(app, page, out, { dither: false });
  const wav = readWav(await readFile(out));
  expect(peak(wav.channels[0])).toBeGreaterThan(0.1);
  expect(peak(wav.channels[0])).toBeLessThanOrEqual(1);
  const again = path.join(dir, 'again.wav');
  await exportTo(app, page, again, { dither: false });
  // Chromium sums simultaneous voices in no fixed order, so repeats may differ in the last bit or so.
  const repeat = readWav(await readFile(again));
  for (const c of [0, 1]) expect(maxDifference(repeat.channels[c], wav.channels[c])).toBeLessThan(2e-6);

  // Save, quit, reopen: patterns, instruments and effects all come back and sound the same.
  const folder = path.join(dir, 'Scratch.pulse');
  await answerSave(app, folder);
  await page.getByTestId('save').click();
  await expect.poll(async () => (await readFile(path.join(folder, 'project.json'), 'utf8').catch(() => '')).length).toBeGreaterThan(100);
  const saved = await present(page);
  expect(errors).toEqual([]);
  await app.close();
  const second = await launch(dir);
  await ready(second.page);
  await answerOpen(second.app, [folder]);
  await second.page.getByRole('button', { name: 'projects', exact: true }).click();
  await second.page.getByRole('button', { name: /Open/ }).click();
  await expect.poll(async () => (await present(second.page)).patterns.length).toBe(saved.patterns.length);
  const reopened = await present(second.page);
  expect([reopened.tracks, reopened.patterns, reopened.masterEffects]).toEqual([saved.tracks, saved.patterns, saved.masterEffects]);
  const after = path.join(dir, 'reopened.wav');
  await exportTo(second.app, second.page, after, { dither: false });
  const back = readWav(await readFile(after));
  for (const c of [0, 1]) expect(maxDifference(back.channels[c], wav.channels[c])).toBeLessThan(2e-6);
  expect(second.errors).toEqual([]);
  await second.app.close();
});

test('sample library: add, deduplicate, tag, use in a track and as a drum sound', async () => {
  const dir = await tempDir();
  const one = await makeWav(dir, 'My Kick.wav', 0.3, 60, 0.8);
  await writeFile(path.join(dir, 'Copy.wav'), await readFile(one.file));
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await page.getByRole('button', { name: 'library', exact: true }).click();
  await answerOpen(app, [one.file, path.join(dir, 'Copy.wav')]);
  await page.getByTestId('library-add').click();
  await expect(page.getByTestId('sample')).toHaveCount(1);
  await page.getByTestId('sample').getByTitle('Favorite').click();
  await page.getByTestId('sample').getByTitle('Preview and details').click();
  await page.getByLabel('Tags').fill('boom, mine');
  await page.getByLabel('Tags').press('Enter');
  await page.getByPlaceholder('Search name, tag, key').fill('boom');
  await expect(page.getByTestId('sample')).toHaveCount(1);
  await shot(page, 'library');

  await page.getByTestId('add-drums').click();
  await page.getByTestId('tab-instrument').click();
  const select = page.getByLabel('Sample', { exact: true });
  const value = await select.locator('option', { hasText: 'My Kick' }).getAttribute('value');
  await select.selectOption(value!);
  await expect.poll(async () => (await present(page)).tracks.at(-1).channels[0].sampleAssetId).toBeTruthy();
  const out = path.join(dir, 'kit.wav');
  await exportTo(app, page, out, { dither: false });
  expect(peak(readWav(await readFile(out)).channels[0])).toBeGreaterThan(0.3);
  expect(errors).toEqual([]);
  await app.close();
});

test('the three templates render with sensible levels', async () => {
  test.setTimeout(900_000);
  const dir = await tempDir();
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await page.getByRole('button', { name: 'projects', exact: true }).click();
  for (const id of ['dark-melodic', 'euphoric-state', 'beyond-the-void']) {
    await page.getByTestId(`template-${id}`).click();
    // Replacing an unsaved template asks first.
    if (id !== 'dark-melodic') await page.getByRole('button', { name: 'Discard' }).click();
    await expect.poll(async () => (await present(page)).tracks.filter((t: any) => t.clips.length).length, { timeout: 30_000 }).toBeGreaterThan(6);
    const p = await present(page);
    await shot(page, id);
    const out = path.join(SHOTS ?? dir, `${id}.wav`);
    const started = Date.now();
    await exportTo(app, page, out, { dither: false, depth: '32' });
    const wav = readWav(await readFile(out));
    const bar = Math.round((240 / p.bpm) * wav.sampleRate);
    const [l, r] = wav.channels;
    const bars = Array.from({ length: Math.floor(l.length / bar) }, (_, i) => rms(l.subarray(i * bar, (i + 1) * bar)));
    const eight = Array.from({ length: Math.floor(bars.length / 8) }, (_, i) => 20 * Math.log10(Math.max(1e-6, Math.sqrt(bars.slice(i * 8, i * 8 + 8).reduce((a, b) => a + b * b, 0) / 8))));
    console.log(id, JSON.stringify({ seconds: +(l.length / wav.sampleRate).toFixed(1), peak: +Math.max(peak(l), peak(r)).toFixed(3), rms: +(20 * Math.log10(rms(l))).toFixed(1), renderMs: Date.now() - started, eightBarRmsDb: eight.map((x) => Math.round(x)) }));
    expect(Math.max(peak(l), peak(r)), `${id} clips`).toBeLessThanOrEqual(1);
    expect(20 * Math.log10(rms(l)), `${id} too quiet`).toBeGreaterThan(-20);
    // Bars of the arrangement only: what follows is the reverb tail.
    const arranged = Math.round(Math.max(...p.tracks.flatMap((t: any) => t.clips.map((c: any) => c.start + c.duration))) / (240 / p.bpm));
    const quiet = bars.slice(0, arranged).map((v, i) => [i + 1, Math.round(20 * Math.log10(v))]).filter(([, v]) => v < -28);
    console.log(id, 'bars under -28 dB:', JSON.stringify(quiet));
    expect(Math.min(...bars.slice(0, arranged)), `${id} has a near-silent bar`).toBeGreaterThan(0.02);
    await page.waitForTimeout(100);
  }
  expect(errors).toEqual([]);
  await app.close();
});

test('live playback of patterns equals the export, even when edited while playing', async () => {
  test.setTimeout(180_000);
  const dir = await tempDir();
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await page.getByTestId('add-drums').click();
  await page.getByTestId('add-synth').selectOption('Rolling Bass');
  await page.getByTestId('generate-notes').click();
  await page.getByTestId('tab-effects').click();
  await page.getByTestId('add-effect').selectOption('eq');
  await page.getByTestId('add-effect').selectOption('delay');
  // Four bars of both patterns.
  await page.evaluate(() => {
    const h = (window as any).__pulse;
    const p = h.store.getState().history.present;
    const bar = 240 / p.bpm;
    for (const t of p.tracks) for (const c of t.clips) h.run({ type: 'TrimClip', clipId: c.id, start: 0, offset: 0, duration: 4 * bar });
    h.run({ type: 'SetLoop', patch: { enabled: false } });
  });
  const out = path.join(dir, 'ref.wav');
  await answerSave(app, out);
  await page.getByTestId('export').click();
  await page.getByTestId('export-depth').selectOption('32');
  await page.getByLabel('Include effect tails').uncheck();
  await page.getByTestId('export-start').click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 60_000 });
  const reference = readWav(await readFile(out)).channels;

  const recorder = path.resolve('dist/ui/__test_recorder.js');
  await writeFile(recorder, `registerProcessor('rec', class extends AudioWorkletProcessor {
    n = 0;
    process(inputs) { const i = inputs[0]; this.port.postMessage({ block: this.n++, data: i[0] ? [i[0].slice(), (i[1] ?? i[0]).slice()] : null }); return true; }
  });`);
  const captured: number[][] = await page.evaluate(async () => {
    const h = (window as any).__pulse, engine = h.engine, ctx: AudioContext = engine.ctx;
    await ctx.audioWorklet.addModule('app://pulse/__test_recorder.js');
    await ctx.resume();
    const node = new AudioWorkletNode(ctx, 'rec');
    const blocks: { block: number; data: Float32Array[] | null }[] = [];
    node.port.onmessage = (e) => blocks.push(e.data);
    engine.masterNode.connect(node);
    node.connect(ctx.destination);
    h.seek(0);
    await engine.play();
    // Edits that change nothing audible, but force the pending notes to be scheduled again.
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 500));
      h.run({ type: 'CreatePattern', pattern: { id: `unused-${i}`, type: 'notes', name: 'unused', length: 4, notes: [] } });
    }
    await new Promise((r) => setTimeout(r, 500));
    engine.stop();
    await new Promise((r) => setTimeout(r, 200));
    node.disconnect();
    const length = (blocks.at(-1)!.block + 1) * 128;
    const channels = [new Array(length).fill(0), new Array(length).fill(0)];
    for (const b of blocks) b.data?.forEach((d, c) => d.forEach((v, i) => (channels[c][b.block * 128 + i] = v)));
    return channels;
  });
  await rm(recorder);
  const onset = (x: ArrayLike<number>) => { for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 1e-3) return i; return -1; };
  const origin = onset(captured[0]) - onset(reference[0]);
  const n = Math.min(reference[0].length, 6 * 48000);
  expect(captured[0].length - origin).toBeGreaterThan(n);
  for (const c of [0, 1]) {
    const diff = maxDifference(captured[c].slice(origin, origin + n), reference[c].subarray(0, n));
    console.log('realtime vs export, channel', c, diff);
    expect(diff).toBeLessThan(1e-4);
  }
  expect(errors).toEqual([]);
  await app.close();
});

test('the longest template stays smooth while playing', async () => {
  const dir = await tempDir();
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await page.getByRole('button', { name: 'projects', exact: true }).click();
  await page.getByTestId('template-beyond-the-void').click();
  await expect.poll(async () => (await present(page)).tracks.length).toBeGreaterThan(6);
  const result = await page.evaluate(async () => {
    const h = (window as any).__pulse, engine = h.engine;
    // The densest part: the climax.
    h.seek(230);
    const t0 = performance.now();
    await engine.play();
    const startMs = performance.now() - t0;
    const audio0 = engine.ctx.currentTime, wall0 = performance.now();
    let frames = 0, longest = 0, last = wall0;
    await new Promise<void>((done) => {
      const tick = () => {
        const now = performance.now();
        frames++;
        longest = Math.max(longest, now - last);
        last = now;
        now - wall0 < 12_000 ? requestAnimationFrame(tick) : done();
      };
      requestAnimationFrame(tick);
    });
    const wall = (performance.now() - wall0) / 1000, audio = engine.ctx.currentTime - audio0;
    engine.stop();
    return { startMs: Math.round(startMs), fps: +(frames / wall).toFixed(1), longestFrameMs: +longest.toFixed(1), audioVsWallPercent: +((100 * audio) / wall).toFixed(2) };
  });
  console.log('beyond-the-void playback', JSON.stringify(result));
  expect(result.audioVsWallPercent).toBeGreaterThan(99);
  expect(errors).toEqual([]);
  await app.close();
});

test('the remaining editor controls work', async () => {
  const dir = await tempDir();
  const tone = await makeWav(dir, 'Song.wav', 3);
  const { app, page, errors } = await launch(dir);
  await ready(page);
  const track = async (i = -1) => (await present(page)).tracks.at(i);
  const patternOf = async () => { const p = await present(page); return p.patterns.find((x: any) => x.id === p.tracks.at(-1).clips[0].patternId); };

  // Cut a sample out of imported audio, then drag it and a factory sound onto the timeline.
  await answerOpen(app, [tone.file]);
  await page.getByTestId('import').click();
  await expect.poll(async () => (await clips(page)).length).toBe(1);
  await page.getByTestId('extract-sample').click();
  await page.getByRole('button', { name: 'library', exact: true }).click();
  await expect(page.getByTestId('sample')).toHaveCount(1);
  for (const source of [page.getByTestId('sample').locator('[draggable]'), page.getByTestId('library').locator('[draggable]').filter({ hasText: 'Clap' })]) {
    const before = (await clips(page)).length;
    await source.dragTo(page.getByTestId('lanes'), { targetPosition: { x: 500, y: 110 } });
    await expect.poll(async () => (await clips(page)).length).toBe(before + 1);
  }

  // Drum sequencer.
  await page.getByTestId('add-drums').click();
  await page.getByTestId('rhythm-preset').selectOption('Acid Techno');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await page.getByRole('button', { name: 'Humanize', exact: true }).click();
  await page.getByLabel('Kick lane length').fill('12');
  await page.getByLabel('Kick lane length').press('Enter');
  await expect.poll(async () => (await patternOf()).lanes[(await track()).channels[0].id].length).toBe(12);
  await page.getByLabel('Add drum channel').selectOption('kick');
  await expect.poll(async () => (await track()).channels.length).toBe(11);
  await page.getByRole('button', { name: 'Make unique' }).click();
  await expect.poll(async () => (await present(page)).patterns.length).toBe(2);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect.poll(async () => Object.values((await patternOf()).lanes).flatMap((l: any) => l.steps.filter(Boolean)).length).toBe(0);
  await page.getByRole('button', { name: 'Mute Clap' }).click();
  await expect.poll(async () => (await track()).channels[1].mute).toBe(true);

  // Piano roll: chord stamp, velocity lane, arpeggiator, typing keyboard.
  await page.getByTestId('add-synth').selectOption('Init');
  await page.getByLabel('Chord stamp').selectOption('3');
  const roll = (await page.getByTestId('piano-roll').boundingBox())!;
  const canvas = (await page.getByTestId('notes-canvas').boundingBox())!;
  await page.mouse.click(canvas.x + 60, roll.y + roll.height - 90);
  await expect.poll(async () => (await patternOf()).notes.length).toBe(3);
  const vel = (await page.getByTestId('velocity-canvas').boundingBox())!;
  await page.mouse.click(vel.x + 46, vel.y + vel.height - 8);
  await expect.poll(async () => (await patternOf()).notes[0].velocity).toBeLessThan(0.3);
  await page.getByLabel('Arpeggiate').selectOption('up');
  await expect.poll(async () => new Set((await patternOf()).notes.map((n: any) => n.start)).size).toBeGreaterThan(1);
  await page.getByRole('button', { name: /^Keys C/ }).click();
  await page.keyboard.press('a');
  await page.keyboard.press('x');
  await expect(page.getByRole('button', { name: 'Keys C5' })).toBeVisible();

  // Presets.
  await page.getByTestId('tab-instrument').click();
  await page.getByRole('button', { name: 'Save preset' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Test Patch');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('synth-preset')).toHaveValue('Test Patch');
  await page.getByTestId('synth-panel').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('synth-preset').locator('option', { hasText: 'Test Patch' })).toHaveCount(0);

  // Effects: preset, reorder, bypass, remove.
  await page.getByTestId('tab-effects').click();
  await page.getByTestId('add-effect').selectOption('filter');
  await page.getByLabel('Effect preset').selectOption({ index: 1 });
  await expect(page.getByTestId('effect')).toHaveCount(2);
  await page.getByTestId('effect').first().getByTitle('Move later').click();
  await expect.poll(async () => (await track()).effects[1].type).toBe('filter');
  await page.getByRole('button', { name: 'Bypass Filter' }).click();
  await expect.poll(async () => (await track()).effects[1].bypass).toBe(true);
  await page.getByRole('button', { name: 'Remove Filter' }).click();
  await expect(page.getByTestId('effect')).toHaveCount(1);
  expect(errors).toEqual([]);
  await app.close();
});
