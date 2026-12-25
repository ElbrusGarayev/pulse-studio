import type { Project } from '../../../packages/project-model/src/index.ts';
import type { ImportedFile, Snapshot } from './storage.ts';
import type { AddResult, Sample, SamplePatch } from './library.ts';
import type { SavedPattern } from '../../../packages/sequencer/src/pattern-library.ts';
import type { SynthParams } from '../../../packages/project-model/src/index.ts';

export interface OpenResult { project: Project; recovery: Project | null; location: string; untitled: boolean; warning?: string; }
export interface SaveResult { location: string; untitled: boolean; }
export interface ImportResult { files: ImportedFile[]; errors: string[]; }
export interface Recent { dir: string; name: string; at: number; }
export interface Metrics { memoryMB: number; cpuPercent: number; }
export type MenuAction =
  | 'new' | 'open' | 'save' | 'saveAs' | 'duplicateProject' | 'snapshot' | 'import' | 'export'
  | 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'duplicate' | 'split' | 'selectAll' | 'toggleLoop' | 'saveAndClose';

export interface PulseApi {
  silent: boolean;
  init(): Promise<OpenResult>;
  newProject(): Promise<OpenResult>;
  openProject(): Promise<OpenResult | null>;
  openRecent(dir: string): Promise<OpenResult>;
  recents(): Promise<Recent[]>;
  save(p: Project): Promise<SaveResult | null>;
  saveAs(p: Project): Promise<SaveResult | null>;
  duplicate(p: Project): Promise<OpenResult | null>;
  autosave(p: Project): Promise<void>;
  discardAutosave(which?: 'previous'): Promise<void>;
  createSnapshot(p: Project, label: string): Promise<void>;
  listSnapshots(): Promise<Snapshot[]>;
  readSnapshot(id: string): Promise<Project>;
  pickAudio(): Promise<ImportResult>;
  importFiles(files: File[]): Promise<ImportResult>;
  readAudio(file: string): Promise<Uint8Array>;
  chooseExport(defaultName: string): Promise<{ token: string; path: string } | null>;
  writeExport(token: string, data: ArrayBuffer): Promise<void>;
  metrics(): Promise<Metrics>;
  addProjectAudio(name: string, wav: ArrayBuffer): Promise<ImportedFile>;
  libraryList(): Promise<Sample[]>;
  libraryImport(folder: boolean): Promise<AddResult>;
  libraryAddWav(name: string, wav: ArrayBuffer): Promise<AddResult>;
  libraryUpdate(id: string, patch: SamplePatch): Promise<void>;
  libraryRemove(id: string): Promise<void>;
  libraryRead(id: string): Promise<Uint8Array>;
  libraryUse(id: string): Promise<ImportedFile>;
  presetList(): Promise<SynthParams[]>;
  presetSave(preset: SynthParams): Promise<void>;
  presetDelete(name: string): Promise<void>;
  patternList(): Promise<SavedPattern[]>;
  patternSave(pattern: SavedPattern): Promise<void>;
  patternDelete(id: string): Promise<void>;
  midiOpen(): Promise<Uint8Array | null>;
  midiSave(name: string, data: Uint8Array): Promise<string | null>;
  setDirty(dirty: boolean): void;
  closeWindow(): void;
  onMenu(handler: (action: MenuAction) => void): () => void;
}
