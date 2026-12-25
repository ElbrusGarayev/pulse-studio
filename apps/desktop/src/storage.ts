/** Project folder operations. Plain Node, no Electron, so it can be unit tested. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createProject, isSafeAssetFile, parseProject, type Project } from '../../../packages/project-model/src/index.ts';

export const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'aif', 'aiff', 'm4a', 'aac', 'ogg'];
/** Files are decoded in memory, so very large ones are refused with a clear message. */
export const MAX_AUDIO_BYTES = 1024 ** 3;
const MAX_BACKUPS = 20;

const PROJECT = 'project.json';
const AUTOSAVE = 'autosave.json';

export async function writeAtomic(file: string, data: string | Uint8Array) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    const h = await fs.open(tmp, 'w');
    try { await h.writeFile(data); await h.sync(); } finally { await h.close(); }
    await fs.rename(tmp, file);
  } catch (e: any) {
    await fs.rm(tmp, { force: true });
    if (e.code === 'ENOSPC') throw new Error('The disk is full. Nothing was overwritten.');
    throw e;
  }
}

const exists = (p: string) => fs.access(p).then(() => true, () => false);
const serialize = (p: Project) => JSON.stringify(parseProject(p), null, 2);
const readJson = async (file: string) => parseProject(JSON.parse(await fs.readFile(file, 'utf8')));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

export async function initProjectDir(dir: string, name: string): Promise<Project> {
  if (await exists(path.join(dir, PROJECT))) throw new Error('A project already exists in that folder.');
  await fs.mkdir(path.join(dir, 'audio'), { recursive: true });
  await fs.mkdir(path.join(dir, 'snapshots'), { recursive: true });
  const project = createProject(name);
  await writeAtomic(path.join(dir, PROJECT), serialize(project));
  return project;
}

export async function loadProject(dir: string): Promise<{ project: Project; recovery: Project | null }> {
  let project: Project;
  try {
    project = await readJson(path.join(dir, PROJECT));
  } catch (e: any) {
    if (e.code === 'ENOENT') throw new Error(`No PULSE project found in ${dir}`);
    throw new Error(`${path.basename(dir)}: the project file is damaged (${e.message}). Earlier versions are in its snapshots folder.`);
  }
  let recovery: Project | null = null;
  try {
    const auto = await readJson(path.join(dir, AUTOSAVE));
    if (JSON.stringify(auto) !== JSON.stringify(project)) recovery = auto;
  } catch { /* no autosave, or a torn one: the saved project stands */ }
  return { project, recovery };
}

export async function saveProject(dir: string, project: Project) {
  const data = serialize(project);
  const file = path.join(dir, PROJECT);
  const previous = await fs.readFile(file, 'utf8').catch(() => null);
  if (previous !== null && previous !== data) {
    await fs.mkdir(path.join(dir, 'snapshots'), { recursive: true });
    await writeAtomic(path.join(dir, 'snapshots', `auto-${stamp()}.json`), previous);
    const backups = (await fs.readdir(path.join(dir, 'snapshots'))).filter((f) => f.startsWith('auto-')).sort();
    for (const f of backups.slice(0, -MAX_BACKUPS)) await fs.rm(path.join(dir, 'snapshots', f));
  }
  await writeAtomic(file, data);
  await discardAutosave(dir);
}

export const autosaveProject = (dir: string, p: Project) => writeAtomic(path.join(dir, AUTOSAVE), serialize(p));
export const discardAutosave = (dir: string) => fs.rm(path.join(dir, AUTOSAVE), { force: true });

/** Copies a whole project (audio and history) to a new, empty location. */
export async function copyProject(from: string, to: string, project: Project) {
  const a = path.resolve(from), b = path.resolve(to);
  if (a === b) return;
  if (b.startsWith(a + path.sep)) throw new Error('A project cannot be saved inside itself.');
  if (await exists(b) && (await fs.readdir(b)).length) throw new Error('That folder already exists and is not empty. Choose another name.');
  await fs.cp(a, b, { recursive: true, filter: (src) => path.basename(src) !== AUTOSAVE && !src.endsWith('.tmp') });
  await writeAtomic(path.join(b, PROJECT), serialize(project));
}

export interface ImportedFile { id: string; file: string; name: string; }

const hashFile = (file: string) =>
  new Promise<string>((resolve, reject) => {
    const h = createHash('sha1');
    createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex').slice(0, 20)));
  });

/** Copies a source file into the project. The original is only ever read. */
export async function importAudio(dir: string, source: string): Promise<ImportedFile> {
  const ext = path.extname(source).slice(1).toLowerCase();
  const base = path.basename(source);
  if (!AUDIO_EXTENSIONS.includes(ext)) throw new Error(`${base}: unsupported file type`);
  const stat = await fs.stat(source);
  if (!stat.isFile()) throw new Error(`${base}: not a file`);
  if (stat.size === 0) throw new Error(`${base}: the file is empty`);
  if (stat.size > MAX_AUDIO_BYTES) throw new Error(`${base}: larger than 1 GB, which this version cannot load`);
  const id = await hashFile(source);
  const file = `${id}.${ext}`;
  const target = path.join(dir, 'audio', file);
  if (!(await exists(target))) {
    const free = await fs.statfs(dir);
    if (free.bavail * free.bsize < stat.size + 50e6) throw new Error('Not enough free disk space to import this file.');
    await fs.copyFile(source, `${target}.tmp`);
    await fs.rename(`${target}.tmp`, target);
  }
  return { id, file, name: path.basename(source, path.extname(source)) };
}

/** Writes audio the app produced itself (a factory sound) into the project, like an import. */
export async function addAudioBytes(dir: string, name: string, data: Uint8Array): Promise<ImportedFile> {
  const id = createHash('sha1').update(data).digest('hex').slice(0, 20);
  const file = `${id}.wav`;
  const target = path.join(dir, 'audio', file);
  if (!(await exists(target))) await writeAtomic(target, data);
  return { id, file, name: name.slice(0, 120) };
}

export async function readAudio(dir: string, file: string): Promise<Uint8Array> {
  if (!isSafeAssetFile(file)) throw new Error('Invalid audio file name');
  try {
    return await fs.readFile(path.join(dir, 'audio', file));
  } catch {
    throw new Error(`Audio file is missing from the project: ${file}`);
  }
}

export interface Snapshot { id: string; label: string; at: number; auto: boolean; }

export async function createSnapshot(dir: string, project: Project, label: string) {
  const safe = label.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'snapshot';
  await fs.mkdir(path.join(dir, 'snapshots'), { recursive: true });
  await writeAtomic(path.join(dir, 'snapshots', `manual-${stamp()}__${safe}.json`), serialize(project));
}

export async function listSnapshots(dir: string): Promise<Snapshot[]> {
  const files = await fs.readdir(path.join(dir, 'snapshots')).catch(() => [] as string[]);
  const out = await Promise.all(files.filter((f) => f.endsWith('.json')).map(async (f) => {
    const auto = f.startsWith('auto-');
    return { id: f, auto, label: auto ? 'Before save' : f.replace(/^.*__/, '').replace(/\.json$/, ''), at: (await fs.stat(path.join(dir, 'snapshots', f))).mtimeMs };
  }));
  return out.sort((a, b) => b.at - a.at);
}

export async function readSnapshot(dir: string, id: string): Promise<Project> {
  if (!(await listSnapshots(dir)).some((s) => s.id === id)) throw new Error('Unknown snapshot');
  return readJson(path.join(dir, 'snapshots', id));
}
