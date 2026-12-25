import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { PulseApi } from './ipc-types.ts';

const call = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

const api: PulseApi = {
  silent: process.argv.includes('--pulse-silent'),
  init: () => call('app:init'),
  newProject: () => call('project:new'),
  openProject: () => call('project:open'),
  openRecent: (dir) => call('project:openRecent', dir),
  recents: () => call('project:recents'),
  save: (p) => call('project:save', p),
  saveAs: (p) => call('project:saveAs', p),
  duplicate: (p) => call('project:duplicate', p),
  autosave: (p) => call('project:autosave', p),
  discardAutosave: (which) => call('project:discardAutosave', which),
  createSnapshot: (p, label) => call('snapshot:create', p, label),
  listSnapshots: () => call('snapshot:list'),
  readSnapshot: (id) => call('snapshot:read', id),
  pickAudio: () => call('audio:pick'),
  // Paths come only from real dropped File objects; the page cannot invent them.
  importFiles: (files) => call('audio:import', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  readAudio: (file) => call('audio:read', file),
  chooseExport: (name) => call('export:choose', name),
  writeExport: (token, data) => call('export:write', token, data),
  metrics: () => call('app:metrics'),
  addProjectAudio: (name, wav) => call('project:addAudio', name, wav),
  libraryList: () => call('library:list'),
  libraryImport: (folder) => call('library:import', folder),
  libraryAddWav: (name, wav) => call('library:addWav', name, wav),
  libraryUpdate: (id, patch) => call('library:update', id, patch),
  libraryRemove: (id) => call('library:remove', id),
  libraryRead: (id) => call('library:read', id),
  libraryUse: (id) => call('library:use', id),
  presetList: () => call('presets:list'),
  presetSave: (preset) => call('presets:save', preset),
  presetDelete: (name) => call('presets:delete', name),
  patternList: () => call('patterns:list'),
  patternSave: (pattern) => call('patterns:save', pattern),
  patternDelete: (id) => call('patterns:delete', id),
  midiOpen: () => call('midi:open'),
  midiSave: (name, data) => call('midi:save', name, data),
  setDirty: (dirty) => ipcRenderer.send('app:dirty', dirty === true),
  closeWindow: () => ipcRenderer.send('app:close'),
  onMenu: (handler) => {
    const listener = (_e: unknown, action: any) => handler(action);
    ipcRenderer.on('menu', listener);
    return () => ipcRenderer.removeListener('menu', listener);
  },
};
contextBridge.exposeInMainWorld('pulse', api);
