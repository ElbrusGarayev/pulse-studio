/** Measurements, not assertions of speed. Run with `npm run bench`. */
import { expect, test } from '@playwright/test';
import { copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { maxDifference, readWav } from '../helpers/audio.ts';
import { answerOpen, clips, exportTo, launch, makeWav, ready, tempDir } from './helpers.ts';

const SHOTS = process.env.PULSE_SHOTS;

test('a real track: import, play, export unchanged is bit-exact', async () => {
  const real = process.env.PULSE_REAL_FILE;
  test.skip(!real, 'set PULSE_REAL_FILE to a WAV file');
  const dir = await tempDir();
  const copy = path.join(dir, path.basename(real!));
  await copyFile(real!, copy);
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await answerOpen(app, [copy]);
  const t0 = Date.now();
  await page.getByTestId('import').click();
  await expect.poll(() => clips(page).then((c) => c.length), { timeout: 60_000 }).toBe(1);
  const importMs = Date.now() - t0;
  await page.getByTestId('zoom-fit').click();
  await page.getByTestId('play').click();
  await page.waitForTimeout(2500);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'real-track.png') });
  await page.getByTestId('stop').click();
  const out = path.join(dir, 'unchanged.wav');
  const t1 = Date.now();
  const source = readWav(await readFile(copy));
  await exportTo(app, page, out, { depth: '16', dither: false, rate: String(source.sampleRate) });
  console.log(`real track: import ${importMs} ms, export ${Date.now() - t1} ms`);
  const a = source, b = readWav(await readFile(out));
  if (a.bits === 16) {
    // A 44.1 kHz file in a 48 kHz project: the clip length is held in project samples, so it can round by one.
    expect(Math.abs(b.channels[0].length - a.channels[0].length)).toBeLessThanOrEqual(1);
    for (const c of [0, 1]) expect(maxDifference(a.channels[c], b.channels[c])).toBe(0);
    console.log(`real track: ${a.sampleRate} Hz export is sample-identical to the source`);
  }
  expect(errors).toEqual([]);
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

test('16 distinct 7-minute stems, then 32 tracks', async () => {
  test.skip(!process.env.PULSE_BENCH, 'benchmark only');
  test.setTimeout(900_000);
  const dir = await tempDir();
  const files: string[] = [];
  for (let i = 0; i < 16; i++) files.push((await makeWav(dir, `Stem ${i + 1}.wav`, 420, 100 + i * 31, 0.05)).file);
  const { app, page, errors } = await launch(dir);
  await ready(page);
  const memory = () => app.evaluate(({ app: a }) => Math.round(a.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize, 0) / 1024));
  const idleMB = await memory();
  await answerOpen(app, files);
  const t0 = Date.now();
  await page.getByTestId('import').click();
  await expect.poll(() => clips(page).then((c) => c.length), { timeout: 600_000 }).toBe(16);
  const importS = (Date.now() - t0) / 1000;
  await page.waitForTimeout(5000);
  const loadedMB = await memory();

  /** Frame rate, longest frame and audio clock drift while playing. */
  const play = () => page.evaluate(async () => {
    const engine = (window as any).__pulse.engine;
    engine.seek(0);
    await engine.play();
    await new Promise((r) => setTimeout(r, 500));
    const audio0 = engine.ctx.currentTime, wall0 = performance.now();
    let frames = 0, longest = 0, last = wall0;
    await new Promise<void>((done) => {
      const tick = () => {
        const now = performance.now();
        frames++;
        longest = Math.max(longest, now - last);
        last = now;
        now - wall0 < 10_000 ? requestAnimationFrame(tick) : done();
      };
      requestAnimationFrame(tick);
    });
    const wall = (performance.now() - wall0) / 1000, audio = engine.ctx.currentTime - audio0;
    engine.stop();
    return { fps: +(frames / wall).toFixed(1), longestFrameMs: +longest.toFixed(1), audioVsWallPercent: +((100 * audio) / wall).toFixed(2) };
  });
  const play16 = await play();

  const exportTime = async (name: string) => {
    const t = Date.now();
    await exportTo(app, page, path.join(dir, name), { depth: '24' });
    return (Date.now() - t) / 1000;
  };
  const export16 = await exportTime('16.wav');

  await page.evaluate(() => {
    const p = (window as any).__pulse;
    for (const t of p.store.getState().history.present.tracks) p.run({ type: 'DuplicateTrack', trackId: t.id });
  });
  await expect.poll(() => clips(page).then((c) => c.length)).toBe(32);
  const play32 = await play();
  const export32 = await exportTime('32.wav');
  const afterMB = await memory();

  const report = {
    machine: `${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB, macOS ${os.release()} (Darwin)`,
    stems: '16 x 7 min stereo 48 kHz 16-bit (about 1.3 GB on disk)',
    importAndDecodeSeconds: importS,
    memoryMB: { idle: idleMB, loaded16: loadedMB, afterExports: afterMB },
    playback16Tracks: play16, playback32Tracks: play32,
    exportSeconds: { '16 tracks': export16, '32 tracks': export32 },
  };
  console.log(JSON.stringify(report, null, 2));
  await writeFile('docs/benchmark-latest.json', JSON.stringify(report, null, 2) + '\n');
  expect(errors).toEqual([]);
  await app.close();
  await rm(dir, { recursive: true, force: true });
});
