import { expect, test } from '@playwright/test';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { maxDifference, readWav } from '../helpers/audio.ts';
import { answerOpen, answerSave, clips, drag, exportTo, importFiles, launch, makeWav, ready, setBpm, tempDir } from './helpers.ts';

const SR = 48000;
const SHOTS = process.env.PULSE_SHOTS;

test('edit an existing 7-minute track, export it, and reopen the project', async () => {
  const dir = await tempDir();
  const song = await makeWav(dir, 'Long Song.wav', 420);
  const drums = await makeWav(dir, 'Drum Loop.wav', 10, 900, 0.2);
  const originalBytes = await readFile(song.file);
  let { app, page, errors } = await launch(dir);
  await ready(page);
  await setBpm(page, 120);
  await importFiles(app, page, [song.file]);
  expect(await clips(page)).toEqual([{ track: 0, start: 0, offset: 0, duration: 420 }]);

  // Playback advances on the audio clock, and clicking the ruler seeks.
  await page.getByTestId('play').click();
  await expect.poll(() => page.evaluate(() => (window as any).__pulse.engine.position())).toBeGreaterThan(0.5);
  await expect.poll(() => page.locator('[data-meter="master"]').first().getAttribute('data-peak').then(Number)).toBeGreaterThan(0.2);
  const ruler = (await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(ruler.x + 400, ruler.y + 25);
  await expect.poll(() => page.evaluate(() => (window as any).__pulse.engine.position())).toBeGreaterThan(10);
  await page.getByTestId('stop').click();

  // Remove the introduction: stretch the range to 8 s (4 bars) and cut it out.
  await drag(page, 'ruler', [300, 5], [320, 5]);
  await page.getByTestId('delete-range').click();
  expect(await clips(page)).toEqual([{ track: 0, start: 0, offset: 8, duration: 412 }]);

  // Split at bar 3 (4 s).
  await page.mouse.click(ruler.x + 160, ruler.y + 25);
  await page.getByTestId('split').click();
  expect((await clips(page)).map((c) => [c.start, c.offset])).toEqual([[0, 8], [4, 12]]);

  // Repeat the first 8 s.
  await page.getByTestId('duplicate-range').click();
  expect((await clips(page)).map((c) => [c.start, c.offset, c.duration])).toEqual([[0, 8, 4], [4, 12, 4], [8, 8, 4], [12, 12, 4], [16, 16, 404]]);
  await page.getByTestId('undo').click();
  expect(await clips(page)).toHaveLength(2);
  await page.getByTestId('redo').click();
  expect(await clips(page)).toHaveLength(5);

  // A drum track, mixed 6 dB down.
  await page.getByTestId('add-track').click();
  await importFiles(app, page, [drums.file]);
  await page.getByLabel('Track volume').nth(1).fill('-6');
  // The mixer faders need real travel to be usable.
  expect((await page.getByTestId('strip').first().getByLabel('Volume').boundingBox())!.height).toBeGreaterThan(70);
  await page.waitForTimeout(300);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'workflow.png') });

  const out = path.join(dir, 'edit.wav');
  await exportTo(app, page, out, { dither: false });
  const wav = readWav(await readFile(out));
  expect([wav.sampleRate, wav.bits, wav.channels.length, wav.channels[0].length]).toEqual([SR, 24, 2, 420 * SR]);
  const gain = 10 ** (-6 / 20);
  for (const c of [0, 1]) {
    const expected = new Float64Array(420 * SR);
    expected.set(song.channels[c].subarray(8 * SR, 16 * SR), 0);
    expected.set(song.channels[c].subarray(8 * SR), 8 * SR);
    for (let i = 0; i < drums.channels[c].length; i++) expected[i] += gain * drums.channels[c][i];
    expect(maxDifference(wav.channels[c], expected)).toBeLessThan(5e-7);
  }
  expect((await readFile(song.file)).equals(originalBytes)).toBe(true);

  // Deterministic render.
  const again = path.join(dir, 'edit-again.wav');
  await exportTo(app, page, again, { dither: false });
  expect((await readFile(again)).equals(await readFile(out))).toBe(true);

  // Save, quit, reopen.
  const projectDir = path.join(dir, 'My Edit.pulse');
  await answerSave(app, projectDir);
  await page.getByTestId('save').click();
  await expect(page.getByTestId('location')).toHaveText(projectDir);
  await expect(page.getByTestId('project-name')).toHaveValue('My Edit');
  const saved = await clips(page);
  await page.waitForTimeout(1600);
  // Only export history changed since the save.
  await page.getByTestId('save').click();
  await app.close();
  ({ app, page, errors } = await launch(dir));
  await ready(page);
  await expect(page.getByTestId('location')).toHaveText(projectDir);
  expect(await clips(page)).toEqual(saved);
  expect(errors).toEqual([]);
  await app.close();
});

test('mouse editing: move between tracks, trim, fades and keyboard commands', async () => {
  const dir = await tempDir();
  const tone = await makeWav(dir, 'Tone.wav', 8);
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await setBpm(page, 120);
  await importFiles(app, page, [tone.file]);

  await drag(page, 'lanes', [100, 40], [180, 124]); // +2 s, one track down
  expect(await clips(page)).toEqual([{ track: 1, start: 2, offset: 0, duration: 8 }]);
  await drag(page, 'lanes', [82, 124], [122, 124]); // trim start by 1 s
  expect(await clips(page)).toEqual([{ track: 1, start: 3, offset: 1, duration: 7 }]);
  await drag(page, 'lanes', [398, 124], [318, 124]); // trim end by 2 s
  expect(await clips(page)).toEqual([{ track: 1, start: 3, offset: 1, duration: 5 }]);
  await drag(page, 'lanes', [120, 101], [160, 101]); // 1 s fade in, from the handle
  await expect(page.getByTestId('fade-in')).toHaveValue('1');

  await page.keyboard.press('ArrowRight');
  expect((await clips(page))[0].start).toBe(3.5);
  await page.keyboard.press('ArrowLeft');

  const menu = (id: string) => app.evaluate(({ Menu, BrowserWindow }, item) => Menu.getApplicationMenu()!.getMenuItemById(item)!.click(undefined, BrowserWindow.getAllWindows()[0], {} as never), id);
  await menu('duplicate');
  await expect.poll(() => clips(page).then((c) => c.map((x) => x.start))).toEqual([3, 8]);
  await menu('copy');
  await menu('paste');
  await expect.poll(() => clips(page).then((c) => c.length)).toBe(3);
  await menu('selectAll');
  await page.keyboard.press('Delete');
  expect(await clips(page)).toEqual([]);
  await menu('undo');
  await expect.poll(() => clips(page).then((c) => c.length)).toBe(3);
  await menu('undo'); // paste
  await menu('undo'); // duplicate

  // Exported fade, silence before the clip, and solo/mute.
  const out = path.join(dir, 'fade.wav');
  await exportTo(app, page, out, { depth: '32' });
  const wav = readWav(await readFile(out));
  expect(wav.channels[0].length).toBe(8 * SR);
  const expected = new Float64Array(8 * SR);
  for (let i = 0; i < 5 * SR; i++) expected[3 * SR + i] = tone.channels[0][SR + i] * Math.min(1, i / SR);
  expect(maxDifference(wav.channels[0], expected)).toBeLessThan(1e-4);

  await page.getByTestId('solo').nth(0).click(); // the empty track
  await exportTo(app, page, out, { depth: '32' });
  expect(maxDifference(readWav(await readFile(out)).channels[0], new Float64Array(8 * SR))).toBe(0);
  expect(errors).toEqual([]);
  await app.close();
});

test('realtime playback matches the source sample for sample, including loop wraps', async () => {
  const dir = await tempDir();
  const tone = await makeWav(dir, 'Loop.wav', 8);
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await setBpm(page, 120);
  await importFiles(app, page, [tone.file]);
  await page.evaluate(() => (window as any).__pulse.run({ type: 'SetLoop', patch: { enabled: true, start: 0, end: 2 } }));

  // A worklet on the audio thread records every render quantum in order. It counts its own blocks:
  // Chromium's `currentFrame` is occasionally one quantum stale, which misplaces a block.
  // Served from the app origin because of the CSP.
  const recorder = path.resolve('dist/ui/__test_recorder.js');
  await writeFile(recorder, `registerProcessor('rec', class extends AudioWorkletProcessor {
    n = 0;
    process(inputs) { const c = inputs[0][0]; this.port.postMessage({ block: this.n++, frame: currentFrame, data: c ? c.slice() : null }); return true; }
  });`);
  page.on('console', (m) => m.text().startsWith('recorder:') && console.log(m.text()));
  const captured: number[] = await page.evaluate(async () => {
    const engine = (window as any).__pulse.engine;
    const ctx: AudioContext = engine.ctx;
    await ctx.audioWorklet.addModule('app://pulse/__test_recorder.js');
    await ctx.resume();
    const node = new AudioWorkletNode(ctx, 'rec');
    const blocks: { block: number; frame: number; data: Float32Array | null }[] = [];
    node.port.onmessage = (e) => blocks.push(e.data);
    engine.masterNode.connect(node);
    node.connect(ctx.destination);
    await engine.play();
    await new Promise((r) => setTimeout(r, 9000));
    engine.stop();
    await new Promise((r) => setTimeout(r, 200));
    node.disconnect();
    const stale = blocks.filter((b) => b.frame - blocks[0].frame !== b.block * 128).length;
    if (stale) console.warn(`recorder: currentFrame disagreed with the block count ${stale} time(s)`);
    const out = new Array(blocks.length * 128).fill(0);
    for (const b of blocks) b.data?.forEach((v, i) => (out[b.block * 128 + i] = v));
    return out;
  });
  await rm(recorder);

  const src = tone.channels[0];
  const firstSource = src.findIndex((v) => Math.abs(v) > 1e-3);
  const firstHeard = captured.findIndex((v) => Math.abs(v) > 1e-3);
  const origin = firstHeard - firstSource;
  const n = 8 * SR; // four passes through the loop
  expect(captured.length - origin).toBeGreaterThan(n);
  const expected = Float64Array.from({ length: n }, (_, i) => src[i % (2 * SR)]);
  const heard = Float64Array.from({ length: n }, (_, i) => captured[origin + i]);
  const diff = maxDifference(heard, expected);
  // Report where the runs of mismatching samples start, and how far off the audio is there.
  const runs: { at: number; lag: number | null }[] = [];
  for (let i = 0; i < n; i++) {
    if (Math.abs(heard[i] - expected[i]) <= 1e-4) continue;
    let lag: number | null = null;
    for (let d = -20000; d <= 20000 && lag === null; d++) {
      let ok = true;
      for (let k = 64; k < 320 && ok; k++) ok = Math.abs((captured[origin + i + k + d] ?? 9) - expected[i + k]) < 1e-4;
      if (ok) lag = d;
    }
    runs.push({ at: i, lag });
    i += 4096;
  }
  if (runs.length) console.log(JSON.stringify({ origin, runs: runs.slice(0, 20), count: runs.length }));
  console.log(`realtime vs source over 4 loop passes: max difference ${diff.toExponential(2)}`);
  expect(diff).toBeLessThan(1e-4);
  expect(errors).toEqual([]);
  await app.close();
});

test('bad files, cancelled export, resampled export and crash recovery', async () => {
  const dir = await tempDir();
  const tone = await makeWav(dir, 'Tone.wav', 4);
  const big = await makeWav(dir, 'Big.wav', 600);
  const broken = path.join(dir, 'broken.mp3');
  await (await import('node:fs/promises')).writeFile(broken, 'this is not audio '.repeat(100));
  let { app, page } = await launch(dir);
  await ready(page);

  await answerOpen(app, [broken]);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'could not decode' })).toBeVisible();
  expect(await clips(page)).toEqual([]);

  await importFiles(app, page, [tone.file]);
  const out = path.join(dir, 'r96.wav');
  await exportTo(app, page, out, { rate: '96000', depth: '16' });
  const wav = readWav(await readFile(out));
  expect([wav.sampleRate, wav.bits, wav.channels[0].length]).toEqual([96000, 16, 4 * 96000]);

  // Cancelling must leave no file behind.
  await importFiles(app, page, [big.file]);
  const cancelled = path.join(dir, 'cancelled.wav');
  await answerSave(app, cancelled);
  await page.getByTestId('export').click();
  await page.getByTestId('export-start').click();
  await page.getByRole('button', { name: 'Cancel export' }).click();
  await expect(page.getByTestId('toast').filter({ hasText: 'cancelled' })).toBeVisible();
  await expect(readFile(cancelled)).rejects.toThrow();
  await page.getByRole('button', { name: 'Close' }).click();

  // Kill the app with unsaved work, then recover it.
  const before = await clips(page);
  await page.waitForTimeout(2000);
  app.process().kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 1000));
  ({ app, page } = await launch(dir));
  await page.getByRole('button', { name: 'Recover' }).click();
  await ready(page);
  expect(await clips(page)).toEqual(before);
  app.process().kill('SIGKILL');
});
