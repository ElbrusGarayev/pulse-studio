/** Smoke test of the built .app. Runs only after `npm run package`. */
import { _electron, expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { maxDifference, readWav } from '../helpers/audio.ts';
import { exportTo, makeWav, ready, tempDir } from './helpers.ts';

const APP = path.resolve('release/mac-arm64/PULSE Studio.app/Contents/MacOS/PULSE Studio');

test('the packaged app imports and exports', async () => {
  test.skip(!process.env.PULSE_PACKAGED || !existsSync(APP), 'set PULSE_PACKAGED=1 after packaging');
  const dir = await tempDir();
  const tone = await makeWav(dir, 'Tone.wav', 4);
  const app = await _electron.launch({ executablePath: APP, args: [`--user-data-dir=${path.join(dir, 'userData')}`] });
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = (() => 2) as typeof dialog.showMessageBoxSync; });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await ready(page);
  // The test hook must not exist in a packaged build, so state is read from the screen.
  expect(await page.evaluate(() => '__pulse' in window)).toBe(false);
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as typeof dialog.showOpenDialog; }, tone.file);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('clip-length')).toHaveText('0:04.000');
  const out = path.join(dir, 'out.wav');
  await exportTo(app, page, out, { depth: '16', dither: false });
  expect(maxDifference(readWav(await readFile(out)).channels[0], tone.channels[0])).toBe(0);
  // Instruments synthesize and render inside the packaged app's content security policy.
  await page.getByTestId('add-drums').click();
  await page.getByTestId('add-synth').selectOption('Rolling Bass');
  await page.getByTestId('generate-notes').click();
  const music = path.join(dir, 'music.wav');
  await exportTo(app, page, music, { dither: false });
  expect(maxDifference(readWav(await readFile(music)).channels[0], tone.channels[0])).toBeGreaterThan(0.05);
  expect(errors).toEqual([]);
  await app.close();
  await rm(dir, { recursive: true, force: true });
});
