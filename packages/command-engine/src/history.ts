import type { Asset, Project } from '../../project-model/src/index.ts';
import { applyCommand, type Command } from './commands.ts';

export interface History {
  past: Project[];
  present: Project;
  future: Project[];
  /** Commands with the same key in a row (a fader drag) collapse into one undo step. */
  lastKey: string | null;
}

export const LIMIT = 300;
export const createHistory = (present: Project): History => ({ past: [], present, future: [], lastKey: null });

export function execute(h: History, commands: Command | Command[], key: string | null = null): History {
  const present = (Array.isArray(commands) ? commands : [commands]).reduce(applyCommand, h.present);
  if (present === h.present) return h;
  if (key && key === h.lastKey) return { ...h, present, future: [] };
  return { past: [...h.past.slice(-(LIMIT - 1)), h.present], present, future: [], lastKey: key };
}

/** Imported files stay in the library across undo: the audio is already in the project folder. */
function keepAssets(from: Project, to: Project): Project {
  const missing: Asset[] = from.assets.filter((a) => !to.assets.some((b) => b.id === a.id));
  return missing.length ? { ...to, assets: [...to.assets, ...missing] } : to;
}

export function undo(h: History): History {
  const prev = h.past.at(-1);
  return prev ? { past: h.past.slice(0, -1), present: keepAssets(h.present, prev), future: [h.present, ...h.future], lastKey: null } : h;
}

export function redo(h: History): History {
  const [next, ...rest] = h.future;
  return next ? { past: [...h.past, h.present], present: keepAssets(h.present, next), future: rest, lastKey: null } : h;
}
