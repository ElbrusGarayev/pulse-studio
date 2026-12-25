import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { positionSignal, writeTestWav } from '../helpers/audio.ts';

export const tempDir = () => mkdtemp(path.join(tmpdir(), 'pulse-e2e-'));

export async function launch(dir: string): Promise<{ app: ElectronApplication; page: Page; errors: string[] }> {
  const app = await _electron.launch({ args: ['.', `--user-data-dir=${path.join(dir, 'userData')}`], env: { ...process.env, PULSE_SILENT: '1' } as Record<string, string> });
  await app.evaluate(({ app: a, dialog }, docs) => {
    a.setPath('documents', docs);
    // "Don't Save" on the close prompt, which would otherwise block the test forever.
    dialog.showMessageBoxSync = (() => 2) as typeof dialog.showMessageBoxSync;
  }, dir);
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return { app, page, errors };
}

export const ready = (page: Page) => expect(page.getByTestId('app-ready')).toBeVisible({ timeout: 30_000 });

/** Native dialogs cannot be driven by a test, so their answers are supplied here. */
export const answerOpen = (app: ElectronApplication, files: string[]) =>
  app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog; }, files);
export const answerSave = (app: ElectronApplication, filePath: string) =>
  app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as typeof dialog.showSaveDialog; }, filePath);

export async function makeWav(dir: string, name: string, seconds: number, base = 110, level = 0.3) {
  const channels = positionSignal(seconds, 48000, base, level);
  const file = path.join(dir, name);
  await writeFile(file, writeTestWav(channels, 48000));
  return { file, channels };
}

export async function importFiles(app: ElectronApplication, page: Page, files: string[]) {
  const before = await clips(page);
  await answerOpen(app, files);
  await page.getByTestId('import').click();
  await expect.poll(async () => (await clips(page)).length, { timeout: 60_000 }).toBe(before.length + files.length);
}

export interface TestClip { track: number; start: number; offset: number; duration: number; }
export const clips = (page: Page): Promise<TestClip[]> =>
  page.evaluate(() => (window as any).__pulse.store.getState().history.present.tracks.flatMap((t: any, track: number) =>
    t.clips.map((c: any) => ({ track, start: c.start, offset: c.offset, duration: c.duration }))).sort((a: any, b: any) => a.track - b.track || a.start - b.start));

export async function setBpm(page: Page, bpm: number) {
  await page.getByTestId('bpm').fill(String(bpm));
  await page.getByTestId('bpm').press('Enter');
}

/** Mouse drag on a canvas in canvas coordinates. */
export async function drag(page: Page, testId: string, from: [number, number], to: [number, number]) {
  const box = (await page.getByTestId(testId).boundingBox())!;
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + (from[0] + to[0]) / 2, box.y + (from[1] + to[1]) / 2);
  await page.mouse.move(box.x + to[0], box.y + to[1]);
  await page.mouse.up();
}

export async function exportTo(app: ElectronApplication, page: Page, file: string, o: { depth?: string; rate?: string; range?: string; dither?: boolean } = {}) {
  await answerSave(app, file);
  await page.getByTestId('export').click();
  if (o.depth) await page.getByTestId('export-depth').selectOption(o.depth);
  if (o.rate) await page.getByTestId('export-rate').selectOption(o.rate);
  if (o.range) await page.getByTestId('export-range').selectOption(o.range);
  if (o.dither === false) await page.getByLabel(/Dither/).uncheck();
  await page.getByTestId('export-start').click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 120_000 });
}
