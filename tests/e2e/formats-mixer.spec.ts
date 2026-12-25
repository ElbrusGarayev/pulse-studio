import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { maxDifference, readWav } from '../helpers/audio.ts';
import { clips, exportTo, importFiles, launch, makeWav, ready, tempDir } from './helpers.ts';

const rms = (x: Float64Array, from = 0, to = x.length) => Math.sqrt(x.subarray(from, to).reduce((n, v) => n + v * v, 0) / (to - from));

test('pan, mute and master fader reach the exported audio', async () => {
  const dir = await tempDir();
  const tone = await makeWav(dir, 'Tone.wav', 2);
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await importFiles(app, page, [tone.file]);
  const out = path.join(dir, 'mix.wav');
  const render = async () => { await exportTo(app, page, out, { depth: '32' }); return readWav(await readFile(out)); };

  await page.getByLabel('Track pan').first().fill('-1');
  let wav = await render();
  expect(rms(wav.channels[1])).toBeLessThan(1e-6);
  // Hard left folds the right channel into the left.
  const folded = tone.channels[0].map((v, i) => v + tone.channels[1][i]);
  expect(maxDifference(wav.channels[0], folded)).toBeLessThan(1e-6);

  await page.getByLabel('Track pan').first().fill('0');
  await page.getByTestId('master-strip').getByLabel('Volume').fill('-6');
  wav = await render();
  expect(maxDifference(wav.channels[0], tone.channels[0].map((v) => v * 10 ** (-6 / 20)))).toBeLessThan(1e-6);

  await page.getByTestId('mute').first().click();
  wav = await render();
  expect(rms(wav.channels[0]) + rms(wav.channels[1])).toBe(0);
  expect(errors).toEqual([]);
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

// afconvert ships with macOS. There is no system MP3 or OGG encoder, so those stay unverified.
const FORMATS = [
  ['flac', ['-f', 'flac', '-d', 'flac']],
  ['aiff', ['-f', 'AIFF', '-d', 'BEI16']],
  ['m4a', ['-f', 'm4af', '-d', 'aac', '-b', '192000']],
  ['aac', ['-f', 'adts', '-d', 'aac', '-b', '192000']],
] as const;

test('imports FLAC, AIFF, M4A and AAC', async () => {
  const dir = await tempDir();
  const tone = await makeWav(dir, 'Source.wav', 3);
  const files = FORMATS.map(([ext, args]) => {
    const file = path.join(dir, `as-${ext}.${ext}`);
    execFileSync('afconvert', [...args, tone.file, file]);
    return file;
  });
  const { app, page, errors } = await launch(dir);
  await ready(page);
  await importFiles(app, page, files);
  const found = await clips(page);
  for (const c of found) expect(Math.abs(c.duration - 3)).toBeLessThan(0.15);

  const out = path.join(dir, 'one.wav');
  for (const [i, [ext]] of FORMATS.entries()) {
    await page.getByTestId('solo').nth(i).click();
    await exportTo(app, page, out, { depth: '32' });
    const x = readWav(await readFile(out)).channels[0];
    if (ext === 'flac' || ext === 'aiff') expect(maxDifference(x, tone.channels[0], 0, 3 * 48000), ext).toBeLessThan(5e-5);
    else expect(Math.abs(rms(x, 48000, 96000) - rms(tone.channels[0], 48000, 96000)), ext).toBeLessThan(0.01);
    await page.getByTestId('solo').nth(i).click();
  }
  expect(errors).toEqual([]);
  await app.close();
  await rm(dir, { recursive: true, force: true });
});
