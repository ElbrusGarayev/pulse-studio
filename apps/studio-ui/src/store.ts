import { create } from 'zustand';
import { createProject, type Clip, type Grid, type Project } from '../../../packages/project-model/src/index.ts';
import { createHistory, execute, redo, undo, type Command, type History } from '../../../packages/command-engine/src/index.ts';

export interface Toast { id: number; text: string; kind: 'info' | 'warn' | 'error'; }
export interface Choice { label: string; value: string; primary?: boolean; }
export interface Dialog { title: string; body?: string; choices: Choice[]; input?: string; resolve: (value: string | null, text: string) => void; }
export interface MenuItem { label: string; run: () => void; disabled?: boolean; }

export interface State {
  history: History;
  /** The project as last saved; anything else is unsaved work. */
  saved: Project;
  ready: boolean;
  location: string;
  untitled: boolean;
  playing: boolean;
  metronome: boolean;
  follow: boolean;
  grid: Grid;
  pxPerSec: number;
  scrollX: number;
  scrollY: number;
  selection: string[];
  trackId: string | null;
  clipboard: { trackIndex: number; clip: Clip }[];
  tab: 'mixer' | 'drums' | 'piano' | 'instrument' | 'effects' | 'editor';
  /** Pattern and drum channel open in the editors. */
  patternId: string | null;
  channelId: string | null;
  panels: { left: boolean; right: boolean; bottom: boolean; bottomHeight: number };
  /** Bumped when decoded audio or waveforms arrive. */
  assetsVersion: number;
  /** Bumped when the saved pattern library changes. */
  patternsVersion: number;
  busy: string | null;
  toasts: Toast[];
  dialog: Dialog | null;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  exportOpen: boolean;
}

const initial = createProject();

export const useStore = create<State>(() => ({
  history: createHistory(initial),
  saved: initial,
  ready: false,
  location: '',
  untitled: true,
  playing: false,
  metronome: false,
  follow: true,
  grid: '1/4',
  pxPerSec: 40,
  scrollX: 0,
  scrollY: 0,
  selection: [],
  trackId: null,
  clipboard: [],
  tab: 'mixer',
  patternId: null,
  channelId: null,
  panels: { left: true, right: true, bottom: true, bottomHeight: 330 },
  assetsVersion: 0,
  patternsVersion: 0,
  busy: null,
  toasts: [],
  dialog: null,
  menu: null,
  exportOpen: false,
}));

export const set = useStore.setState;
export const get = useStore.getState;
export const project = () => get().history.present;
export const useProject = () => useStore((s) => s.history.present);

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-4), { id, text, kind }] }));
  if (kind !== 'error') setTimeout(() => dismiss(id), 6000);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/** Every project edit goes through here. */
export function run(commands: Command | Command[], mergeKey: string | null = null) {
  try {
    set((s) => ({ history: execute(s.history, commands, mergeKey) }));
  } catch (e) {
    toast((e as Error).message, 'error');
  }
}

const pruneSelection = (h: History, ids: string[]) => ids.filter((id) => h.present.tracks.some((t) => t.clips.some((c) => c.id === id)));
export const undoEdit = () => set((s) => { const history = undo(s.history); return { history, selection: pruneSelection(history, s.selection) }; });
export const redoEdit = () => set((s) => { const history = redo(s.history); return { history, selection: pruneSelection(history, s.selection) }; });

export const ask = (title: string, body: string, choices: Choice[], input?: string) =>
  new Promise<{ value: string | null; text: string }>((resolve) => {
    set({ dialog: { title, body, choices, input, resolve: (value, text) => { set({ dialog: null }); resolve({ value, text }); } } });
  });
