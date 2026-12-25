import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { clips, launch, ready, tempDir } from './helpers.ts';

const SHOTS = process.env.PULSE_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const present = (page: Page) => page.evaluate(() => (window as any).__pulse.store.getState().history.present);

test('patterns: built-in, saving, reuse on another track and in another project', async () => {
  const dir = await tempDir();
  const first = await launch(dir);
  let { page } = first;
  await ready(page);
  await page.getByRole('button', { name: 'patterns', exact: true }).click();
  await shot(page, 'patterns-empty');

  const made = (x: any) => x.tracks.filter((t: any) => t.kind !== 'audio');
  // Everything is filed under a category; the kicks are together.
  const group = (name: string) => page.getByRole('button', { name: new RegExp(`^${name} \\d+$`) });
  await group('Kick').click();
  await expect(page.getByRole('button', { name: 'Add Four on the floor' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Sixteenth hats' })).toHaveCount(0);
  await shot(page, 'patterns-kick');
  await group('Kick').click();
  // A built-in melody makes its own track.
  await page.getByPlaceholder('Search patterns').fill('Ghost');
  await page.getByRole('button', { name: /^Add Ghost/ }).click();
  let p = await present(page);
  expect(made(p).map((t: any) => t.kind)).toEqual(['synth']);
  expect(p.patterns[0].notes.length).toBeGreaterThan(5);
  await page.getByRole('button', { name: /^Listen to Ghost/ }).click();
  // The preview renders the pattern on its own; a failure would surface as an error message.
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as any).__pulse.store.getState().toasts.filter((t: any) => t.kind === 'error'))).toEqual([]);

  // A built-in beat makes a drum track with the channels it needs.
  await page.getByPlaceholder('Search patterns').fill('Classic Techno');
  await page.getByRole('button', { name: 'Add Classic Techno' }).click();
  p = await present(page);
  expect(made(p).map((t: any) => t.kind)).toEqual(['synth', 'drum']);
  expect(Object.keys(p.patterns[1].lanes)).toHaveLength(4);
  await page.getByPlaceholder('Search patterns').fill('');

  // Save the beat from the drum editor under a new name.
  await page.getByTestId('save-pattern').click();
  await page.getByRole('dialog').getByRole('textbox').fill('My Beat');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Listen to My Beat' })).toBeVisible();

  // Save the melody from the project list.
  await page.getByRole('button', { name: /^Save Ghost/ }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('My Melody');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Listen to My Melody' })).toBeVisible();

  // A drum part goes on a track of its own, next to the beat rather than after it.
  await group('Hi-hats').click();
  await page.getByRole('button', { name: 'Add Sixteenth hats' }).click();
  p = await present(page);
  expect(p.tracks.at(-1).name).toBe('Hi-hats');
  expect(p.tracks.at(-1).clips[0].start).toBe(0);
  await group('Hi-hats').click();

  // Drag a project melody onto a second synth track: it is the same pattern there.
  await page.getByTestId('add-synth').selectOption('Hypnotic Pluck');
  p = await present(page);
  const lane = p.tracks.findIndex((t: any) => t.name === 'Hypnotic Pluck');
  const ghost = p.patterns[0];
  const before = (await clips(page)).length;
  const row = page.getByTestId('pattern-row').filter({ has: page.getByRole('button', { name: /^Save Ghost/ }) });
  // Hide the editor so the new track's lane is on screen.
  await page.evaluate(() => (window as any).__pulse.store.setState((st: any) => ({ panels: { ...st.panels, bottom: false } })));
  await row.scrollIntoViewIfNeeded();
  const side = (await row.boundingBox())!;
  const area = (await page.getByTestId('lanes').boundingBox())!;
  const top = p.tracks.slice(0, lane).reduce((y: number, t: any) => y + t.height, 0);
  await page.mouse.move(side.x + 20, side.y + 8);
  await page.mouse.down();
  await page.mouse.move(area.x + 40, area.y + top + 30, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await clips(page)).length).toBe(before + 1);
  p = await present(page);
  expect(p.tracks[lane].clips.map((c: any) => c.patternId)).toContain(ghost.id);
  await shot(page, 'patterns');
  expect(first.errors).toEqual([]);
  await first.app.close();

  // Saved patterns survive a restart and go into a brand new project.
  const second = await launch(dir);
  page = second.page;
  await ready(page);
  await page.getByRole('button', { name: 'projects', exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect.poll(async () => (await present(page)).patterns.length).toBe(0);
  await page.getByRole('button', { name: 'patterns', exact: true }).click();
  for (const name of ['Full beats', 'Melody']) await page.getByRole('button', { name: new RegExp(`^${name} \\d+$`) }).click();
  await page.getByRole('button', { name: 'Add My Beat' }).click();
  await page.getByRole('button', { name: 'Add My Melody' }).click();
  p = await present(page);
  expect(made(p).map((t: any) => t.kind)).toEqual(['drum', 'synth']);
  expect(p.patterns.map((x: any) => x.name)).toEqual(['My Beat', 'My Melody']);
  expect(await clips(page)).toHaveLength(2);

  await page.getByRole('button', { name: 'Delete My Beat' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Listen to My Beat' })).toHaveCount(0);
  expect(second.errors).toEqual([]);
  await second.app.close();
});
