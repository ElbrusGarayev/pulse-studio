import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, type MenuItemConstructorOptions } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseProject, type Project } from '../../../packages/project-model/src/index.ts';
import * as store from './storage.ts';
import { Library } from './library.ts';
import { parseSavedPattern, type SavedPattern } from '../../../packages/sequencer/src/pattern-library.ts';
import type { ImportResult, MenuAction, OpenResult, Recent, SaveResult } from './ipc-types.ts';

const devUrl = app.isPackaged ? undefined : process.env.PULSE_DEV_URL;
const silent = !app.isPackaged && process.env.PULSE_SILENT === '1';
const uiDir = path.join(__dirname, '..', 'ui');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win: BrowserWindow | null = null;
let current = '';
let previous = '';
let currentId = '';
let dirty = false;
const exportTargets = new Map<string, string>();
let library: Library;
const presetsFile = () => path.join(app.getPath('userData'), 'presets.json');

async function readPresets(): Promise<any[]> {
  try { const x = JSON.parse(await fs.readFile(presetsFile(), 'utf8')); return Array.isArray(x) ? x : []; } catch { return []; }
}

const patternsFile = () => path.join(app.getPath('userData'), 'patterns.json');
/** Damaged entries are skipped rather than hiding the whole collection. */
async function readPatterns(): Promise<SavedPattern[]> {
  let text: string;
  try { text = await fs.readFile(patternsFile(), 'utf8'); }
  catch (e: any) { if (e.code === 'ENOENT') return []; throw e; }
  const data = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('The saved pattern file is damaged.');
  return data.flatMap((x) => { try { return [parseSavedPattern(x)]; } catch { return []; } });
}
/** One change at a time, so that two quick saves cannot lose each other. */
let patternQueue: Promise<unknown> = Promise.resolve();
function changePatterns(fn: (all: SavedPattern[]) => SavedPattern[]) {
  const next = patternQueue.then(async () => store.writeAtomic(patternsFile(), JSON.stringify(fn(await readPatterns()), null, 1)));
  patternQueue = next.catch(() => {});
  return next;
}

function wavBytes(data: unknown): Uint8Array {
  if (!(data instanceof ArrayBuffer) || data.byteLength < 44 || data.byteLength > 200e6 || Buffer.from(data, 0, 4).toString('latin1') !== 'RIFF') throw new Error('Not WAV data');
  return new Uint8Array(data);
}

const untitledRoot = () => path.join(app.getPath('userData'), 'Untitled');
const stateFile = () => path.join(app.getPath('userData'), 'state.json');
const isUntitled = (dir: string) => path.dirname(dir) === untitledRoot();
const projectsFolder = () => path.join(app.getPath('documents'), 'PULSE Studio');

async function readState(): Promise<{ last: string; recents: Recent[] }> {
  try {
    const s = JSON.parse(await fs.readFile(stateFile(), 'utf8'));
    return { last: String(s.last ?? ''), recents: Array.isArray(s.recents) ? s.recents : [] };
  } catch { return { last: '', recents: [] }; }
}

async function remember(dir: string, name: string) {
  const s = await readState();
  const recents = s.recents.filter((r) => r.dir !== dir);
  if (!isUntitled(dir)) recents.unshift({ dir, name, at: Date.now() });
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  await store.writeAtomic(stateFile(), JSON.stringify({ last: dir, recents: recents.slice(0, 15) }));
}

async function open(dir: string): Promise<OpenResult> {
  const { project, recovery } = await store.loadProject(dir);
  previous = current;
  current = dir;
  currentId = project.id;
  exportTargets.clear();
  await remember(dir, project.name);
  return { project, recovery, location: dir, untitled: isUntitled(dir) };
}

async function newProject(): Promise<OpenResult> {
  const dir = path.join(untitledRoot(), `${randomUUID()}.pulse`);
  await store.initProjectDir(dir, 'Untitled');
  return open(dir);
}

async function chooseProjectDir(title: string, suggested: string): Promise<string | null> {
  await fs.mkdir(projectsFolder(), { recursive: true });
  const name = suggested.replace(/[/\\:]/g, '-').trim() || 'Untitled';
  const r = await dialog.showSaveDialog(win!, { title, defaultPath: path.join(projectsFolder(), `${name}.pulse`), buttonLabel: 'Save Project' });
  if (r.canceled || !r.filePath) return null;
  return r.filePath.endsWith('.pulse') ? r.filePath : `${r.filePath}.pulse`;
}

async function saveAs(project: Project): Promise<SaveResult | null> {
  const dir = await chooseProjectDir('Save Project As', project.name);
  if (!dir) return null;
  const from = current;
  if (dir === from) await store.saveProject(dir, project);
  else {
    // An untitled project takes its name from the folder the user picked.
    if (project.name === 'Untitled') project = { ...project, name: path.basename(dir, '.pulse') };
    await store.copyProject(from, dir, project);
    if (isUntitled(from)) await fs.rm(from, { recursive: true, force: true });
    else await store.discardAutosave(from);
  }
  current = dir;
  await remember(dir, project.name);
  return { location: dir, untitled: false };
}

async function importPaths(paths: unknown[]): Promise<ImportResult> {
  const out: ImportResult = { files: [], errors: [] };
  for (const p of paths.slice(0, 200)) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) continue;
    try { out.files.push(await store.importAudio(current, p)); }
    catch (e: any) { out.errors.push(e.message); }
  }
  return out;
}

function handle(channel: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(channel, (event, ...args) => {
    const url = event.senderFrame?.url ?? '';
    if (!(url.startsWith('app://pulse/') || (devUrl && url.startsWith(devUrl)))) throw new Error('Untrusted sender');
    return fn(...args);
  });
}

function registerIpc() {
  handle('app:init', async () => {
    const { last } = await readState();
    if (last) {
      try { return await open(last); }
      catch (e: any) { return { ...(await newProject()), warning: `Could not reopen the last project. ${e.message}` }; }
    }
    return newProject();
  });
  handle('project:new', newProject);
  handle('project:open', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Open Project (choose the .pulse folder)',
      defaultPath: projectsFolder(),
      properties: ['openDirectory'],
    });
    return r.canceled || !r.filePaths[0] ? null : open(r.filePaths[0]);
  });
  handle('project:openRecent', async (dir: unknown) => {
    if (!(await readState()).recents.some((r) => r.dir === dir)) throw new Error('Not a recent project');
    return open(dir as string);
  });
  handle('project:recents', async () => (await readState()).recents);
  handle('project:save', async (p: unknown) => {
    const project = parseProject(p);
    if (isUntitled(current)) return saveAs(project);
    await store.saveProject(current, project);
    await remember(current, project.name);
    return { location: current, untitled: false };
  });
  handle('project:saveAs', (p: unknown) => saveAs(parseProject(p)));
  handle('project:duplicate', async (p: unknown) => {
    const project = parseProject(p);
    const copy = { ...project, id: randomUUID(), name: `${project.name} copy` };
    const dir = await chooseProjectDir('Duplicate Project', copy.name);
    if (!dir) return null;
    if (dir === current) throw new Error('Choose a different name for the duplicate.');
    await store.copyProject(current, dir, copy);
    return open(dir);
  });
  handle('project:autosave', async (p: unknown) => {
    const project = parseProject(p);
    // A late autosave from the project that was just closed must not land in the new one.
    if (project.id === currentId) await store.autosaveProject(current, project);
  });
  handle('project:discardAutosave', (which: unknown) => {
    const dir = which === 'previous' ? previous : current;
    return dir ? store.discardAutosave(dir) : undefined;
  });
  handle('snapshot:create', (p: unknown, label: unknown) => store.createSnapshot(current, parseProject(p), String(label)));
  handle('snapshot:list', () => store.listSnapshots(current));
  handle('snapshot:read', (id: unknown) => store.readSnapshot(current, String(id)));
  handle('audio:pick', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Import Audio',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: store.AUDIO_EXTENSIONS }],
    });
    return r.canceled ? { files: [], errors: [] } : importPaths(r.filePaths);
  });
  handle('audio:import', (paths: unknown) => importPaths(Array.isArray(paths) ? paths : []));
  handle('audio:read', (file: unknown) => store.readAudio(current, String(file)));
  handle('export:choose', async (name: unknown) => {
    const safe = String(name).replace(/[/\\:]/g, '-').slice(0, 120) || 'export.wav';
    const r = await dialog.showSaveDialog(win!, {
      title: 'Export WAV',
      defaultPath: path.join(app.getPath('music'), safe),
      filters: [{ name: 'WAV audio', extensions: ['wav'] }],
    });
    if (r.canceled || !r.filePath) return null;
    const file = r.filePath.toLowerCase().endsWith('.wav') ? r.filePath : `${r.filePath}.wav`;
    if (path.resolve(file).startsWith(path.join(current, 'audio') + path.sep)) throw new Error('Exports cannot overwrite the project\'s source audio.');
    const token = randomUUID();
    exportTargets.set(token, file);
    return { token, path: file };
  });
  handle('export:write', async (token: unknown, data: unknown) => {
    const file = exportTargets.get(String(token));
    if (!file || !(data instanceof ArrayBuffer)) throw new Error('Invalid export request');
    await store.writeAtomic(file, new Uint8Array(data));
    exportTargets.delete(String(token));
  });
  handle('project:addAudio', (name: unknown, data: unknown) => store.addAudioBytes(current, String(name), wavBytes(data)));
  handle('library:list', () => library.list());
  handle('library:import', async (folder: unknown) => {
    const r = await dialog.showOpenDialog(win!, {
      title: folder === true ? 'Add a folder of samples' : 'Add samples',
      properties: folder === true ? ['openDirectory'] : ['openFile', 'multiSelections'],
      filters: folder === true ? [] : [{ name: 'Audio', extensions: store.AUDIO_EXTENSIONS }],
    });
    return r.canceled ? { added: 0, duplicates: 0, errors: [] } : library.addPaths(r.filePaths);
  });
  handle('library:addWav', (name: unknown, data: unknown) => library.addWav(String(name), wavBytes(data)));
  handle('library:update', (id: unknown, patch: any) => library.update(String(id), patch ?? {}));
  handle('library:remove', (id: unknown) => library.remove(String(id)));
  handle('library:read', async (id: unknown) => fs.readFile((await library.pathOf(String(id))).path));
  handle('library:use', async (id: unknown) => {
    const found = await library.pathOf(String(id));
    const file = await store.importAudio(current, found.path);
    await library.markUsed(String(id));
    return { ...file, name: found.name };
  });
  handle('presets:list', readPresets);
  handle('presets:save', async (preset: any) => {
    if (!preset || typeof preset.preset !== 'string' || !preset.preset.trim() || JSON.stringify(preset).length > 4000) throw new Error('Invalid preset');
    const all = (await readPresets()).filter((p) => p.preset !== preset.preset);
    await store.writeAtomic(presetsFile(), JSON.stringify([...all, preset].slice(-200), null, 1));
  });
  handle('presets:delete', async (name: unknown) => store.writeAtomic(presetsFile(), JSON.stringify((await readPresets()).filter((p) => p.preset !== name), null, 1)));
  handle('patterns:list', readPatterns);
  handle('patterns:save', (raw: unknown) => {
    if (JSON.stringify(raw ?? null).length > 400_000) throw new Error('That pattern is too large to save.');
    const pattern = parseSavedPattern(raw);
    return changePatterns((all) => {
      const rest = all.filter((p) => p.id !== pattern.id);
      if (rest.length >= 500) throw new Error('The pattern library is full (500). Delete some first.');
      return [...rest, pattern];
    });
  });
  handle('patterns:delete', (id: unknown) => changePatterns((all) => all.filter((p) => p.id !== id)));
  handle('midi:open', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Import MIDI', properties: ['openFile'], filters: [{ name: 'MIDI', extensions: ['mid', 'midi'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    if ((await fs.stat(r.filePaths[0])).size > 5e6) throw new Error('That MIDI file is too large.');
    return fs.readFile(r.filePaths[0]);
  });
  handle('midi:save', async (name: unknown, data: unknown) => {
    if (!(data instanceof Uint8Array) || data.length > 5e6) throw new Error('Invalid MIDI data');
    const safe = String(name).replace(/[/\\:]/g, '-').slice(0, 120) || 'pattern';
    const r = await dialog.showSaveDialog(win!, { title: 'Export MIDI', defaultPath: path.join(app.getPath('music'), `${safe}.mid`), filters: [{ name: 'MIDI', extensions: ['mid'] }] });
    if (r.canceled || !r.filePath) return null;
    const file = /\.midi?$/i.test(r.filePath) ? r.filePath : `${r.filePath}.mid`;
    await store.writeAtomic(file, data);
    return file;
  });
  handle('app:metrics', () => {
    const all = app.getAppMetrics();
    return {
      memoryMB: all.reduce((n, m) => n + m.memory.workingSetSize, 0) / 1024,
      cpuPercent: all.reduce((n, m) => n + m.cpu.percentCPUUsage, 0),
    };
  });
  ipcMain.on('app:dirty', (_e, value) => { dirty = value === true; win?.setDocumentEdited(dirty); });
  ipcMain.on('app:close', () => { dirty = false; win?.close(); });
}

function buildMenu() {
  const item = (label: string, action: MenuAction, accelerator?: string): MenuItemConstructorOptions => ({
    id: action, label, accelerator, click: () => win?.webContents.send('menu', action),
  });
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    { label: 'File', submenu: [
      item('New Project', 'new', 'CmdOrCtrl+N'), item('Open…', 'open', 'CmdOrCtrl+O'), { type: 'separator' },
      item('Save', 'save', 'CmdOrCtrl+S'), item('Save As…', 'saveAs', 'CmdOrCtrl+Shift+S'), item('Duplicate Project…', 'duplicateProject'),
      item('Create Snapshot', 'snapshot'), { type: 'separator' },
      item('Import Audio…', 'import', 'CmdOrCtrl+I'), item('Export WAV…', 'export', 'CmdOrCtrl+Shift+E'),
    ] },
    { label: 'Edit', submenu: [
      item('Undo', 'undo', 'CmdOrCtrl+Z'), item('Redo', 'redo', 'CmdOrCtrl+Shift+Z'), { type: 'separator' },
      item('Cut', 'cut', 'CmdOrCtrl+X'), item('Copy', 'copy', 'CmdOrCtrl+C'), item('Paste', 'paste', 'CmdOrCtrl+V'),
      item('Duplicate', 'duplicate', 'CmdOrCtrl+D'), item('Split at Playhead', 'split', 'CmdOrCtrl+E'),
      item('Select All', 'selectAll', 'CmdOrCtrl+A'),
    ] },
    { label: 'Transport', submenu: [item('Toggle Loop', 'toggleLoop', 'CmdOrCtrl+L')] },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }])] },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 640,
    backgroundColor: '#101216', title: 'PULSE Studio', titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
      additionalArguments: silent ? ['--pulse-silent'] : [],
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_w, _p, done) => done(false));
  win.webContents.on('render-process-gone', async (_e, details) => {
    await dialog.showMessageBox({ type: 'error', message: 'PULSE Studio stopped unexpectedly', detail: `${details.reason}. Your autosaved work will be offered for recovery.` });
    dirty = false;
    win?.reload();
  });
  win.on('close', (e) => {
    if (!dirty) return;
    e.preventDefault();
    const choice = dialog.showMessageBoxSync(win!, {
      type: 'warning', message: 'Save changes before closing?',
      buttons: ['Save', 'Cancel', "Don't Save"], defaultId: 0, cancelId: 1,
    });
    if (choice === 0) win!.webContents.send('menu', 'saveAndClose');
    if (choice === 2) void store.discardAutosave(current).then(() => { dirty = false; win?.close(); });
  });
  win.on('closed', () => { win = null; dirty = false; });
  await win.loadURL(devUrl ?? 'app://pulse/index.html');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { win?.restore(); win?.focus(); });
  app.whenReady().then(async () => {
    protocol.handle('app', (request) => {
      const url = new URL(request.url);
      const file = path.join(uiDir, path.normalize(decodeURIComponent(url.pathname)));
      if (url.host !== 'pulse' || !file.startsWith(uiDir + path.sep)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    library = new Library(path.join(app.getPath('userData'), 'library'));
    registerIpc();
    buildMenu();
    await createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) void createWindow(); });
  });
  app.on('window-all-closed', () => app.quit());
}
