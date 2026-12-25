/** The user's sample library and instrument presets: plain files plus a JSON index, shared by all projects. */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AUDIO_EXTENSIONS, writeAtomic } from './storage.ts';

export const CATEGORIES = ['One-shot', 'Kick', 'Clap', 'Snare', 'Hi-hat', 'Percussion', 'Drum loop', 'Bass', 'Acid', 'Synth', 'Pad', 'Atmosphere', 'Vocal', 'Riser', 'Impact', 'FX'] as const;
const MAX_FOLDER_FILES = 500;
const MAX_SAMPLE_BYTES = 200 * 1024 * 1024;

export interface Sample {
  id: string;
  file: string;
  name: string;
  category: string;
  tags: string[];
  favorite: boolean;
  bpm: number | null;
  key: string;
  duration: number | null;
  addedAt: number;
  usedAt: number;
}
export interface SamplePatch { name?: string; category?: string; tags?: string[]; favorite?: boolean; bpm?: number | null; key?: string; duration?: number; }
export interface AddResult { added: number; duplicates: number; errors: string[]; }

const guess: [RegExp, string][] = [
  [/kick|bd[_ -]/i, 'Kick'], [/clap/i, 'Clap'], [/snare|sd[_ -]/i, 'Snare'], [/hat|hh/i, 'Hi-hat'], [/perc|shaker|tom|ride/i, 'Percussion'],
  [/loop/i, 'Drum loop'], [/acid/i, 'Acid'], [/bass|sub/i, 'Bass'], [/pad/i, 'Pad'], [/atmos|drone|ambien/i, 'Atmosphere'], [/vox|vocal/i, 'Vocal'],
  [/riser|sweep/i, 'Riser'], [/impact|boom/i, 'Impact'], [/synth|lead|stab/i, 'Synth'], [/fx/i, 'FX'],
];
export const guessCategory = (name: string) => guess.find(([re]) => re.test(name))?.[1] ?? 'One-shot';

export class Library {
  private root: string;
  /** Changes are applied one at a time so that concurrent requests cannot lose each other's edits. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(root: string) { this.root = root; }

  private index = () => path.join(this.root, 'index.json');
  private files = () => path.join(this.root, 'files');

  async list(): Promise<Sample[]> {
    let text: string;
    try { text = await fs.readFile(this.index(), 'utf8'); }
    catch (e: any) { if (e.code === 'ENOENT') return []; throw e; }
    const data = JSON.parse(text);
    if (!Array.isArray(data)) throw new Error('The sample library index is damaged.');
    return data;
  }

  private change<T>(fn: (items: Sample[]) => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      await fs.mkdir(this.files(), { recursive: true });
      const items = await this.list();
      const result = await fn(items);
      await writeAtomic(this.index(), JSON.stringify(items, null, 1));
      return result;
    });
    this.queue = next.catch(() => {});
    return next;
  }

  private async insert(items: Sample[], data: Buffer, ext: string, name: string, out: AddResult) {
    const id = createHash('sha1').update(data).digest('hex').slice(0, 20);
    if (items.some((s) => s.id === id)) { out.duplicates++; return; }
    const file = `${id}.${ext}`;
    await writeAtomic(path.join(this.files(), file), data);
    items.push({ id, file, name: name.slice(0, 120), category: guessCategory(name), tags: [], favorite: false, bpm: Number(/(\d{2,3})\s*bpm/i.exec(name)?.[1]) || null, key: '', duration: null, addedAt: Date.now(), usedAt: 0 });
    out.added++;
  }

  addPaths(paths: string[]): Promise<AddResult> {
    return this.change(async (items) => {
      const out: AddResult = { added: 0, duplicates: 0, errors: [] };
      const queue = [...paths];
      let seen = 0;
      while (queue.length && seen < MAX_FOLDER_FILES) {
        const p = queue.shift()!;
        try {
          const stat = await fs.lstat(p);
          if (stat.isSymbolicLink()) continue;
          if (stat.isDirectory()) {
            queue.push(...(await fs.readdir(p)).filter((n) => !n.startsWith('.')).sort().map((n) => path.join(p, n)));
            continue;
          }
          const ext = path.extname(p).slice(1).toLowerCase();
          if (!AUDIO_EXTENSIONS.includes(ext)) continue;
          seen++;
          if (stat.size === 0 || stat.size > MAX_SAMPLE_BYTES) { out.errors.push(`${path.basename(p)}: empty or larger than 200 MB`); continue; }
          await this.insert(items, await fs.readFile(p), ext, path.basename(p, path.extname(p)), out);
        } catch (e: any) { out.errors.push(`${path.basename(p)}: ${e.message}`); }
      }
      if (queue.length) out.errors.push(`Stopped after ${MAX_FOLDER_FILES} files. Import the rest in smaller folders.`);
      return out;
    });
  }

  addWav(name: string, data: Uint8Array): Promise<AddResult> {
    return this.change(async (items) => {
      const out: AddResult = { added: 0, duplicates: 0, errors: [] };
      await this.insert(items, Buffer.from(data), 'wav', name, out);
      return out;
    });
  }

  update(id: string, patch: SamplePatch) {
    return this.change(async (items) => {
      const s = items.find((x) => x.id === id);
      if (!s) throw new Error('Unknown sample');
      if (typeof patch.name === 'string' && patch.name.trim()) s.name = patch.name.trim().slice(0, 120);
      if (typeof patch.category === 'string' && (CATEGORIES as readonly string[]).includes(patch.category)) s.category = patch.category;
      if (Array.isArray(patch.tags)) s.tags = patch.tags.map((t) => String(t).trim().slice(0, 30)).filter(Boolean).slice(0, 20);
      if (typeof patch.favorite === 'boolean') s.favorite = patch.favorite;
      if (patch.bpm === null || (typeof patch.bpm === 'number' && patch.bpm >= 20 && patch.bpm <= 400)) s.bpm = patch.bpm;
      if (typeof patch.key === 'string') s.key = patch.key.slice(0, 20);
      if (typeof patch.duration === 'number' && patch.duration > 0) s.duration = patch.duration;
    });
  }

  remove(id: string) {
    return this.change(async (items) => {
      const i = items.findIndex((x) => x.id === id);
      if (i < 0) return;
      await fs.rm(path.join(this.files(), items[i].file), { force: true });
      items.splice(i, 1);
    });
  }

  /** Path of a library file, looked up by id so callers can never name a path. */
  async pathOf(id: string): Promise<{ path: string; name: string }> {
    const s = (await this.list()).find((x) => x.id === id);
    if (!s || !/^[a-f0-9]{20}\.[a-z0-9]{2,5}$/.test(s.file)) throw new Error('Unknown sample');
    return { path: path.join(this.files(), s.file), name: s.name };
  }

  async markUsed(id: string) {
    await this.change(async (items) => { const s = items.find((x) => x.id === id); if (s) s.usedAt = Date.now(); });
  }
}
