import type { PulseApi } from '../../desktop/src/ipc-types.ts';
declare global {
  interface Window { pulse: PulseApi; __pulse?: unknown; }
}
export {};
