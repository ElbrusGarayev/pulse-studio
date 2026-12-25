import type { Project } from '../../project-model/src/index.ts';
import { createMix, scheduleAudio, schedulePatterns, SoundCache } from './schedule.ts';

export interface RenderOptions {
  from: number;
  to: number;
  sampleRate: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Extra seconds after `to` for reverb, delay and note releases to die away. */
  tail?: number;
  cache?: SoundCache;
}

export async function renderProject(p: Project, buffers: ReadonlyMap<string, AudioBuffer>, o: RenderOptions): Promise<AudioBuffer> {
  const seconds = o.to - o.from + (o.tail ?? 0);
  const length = Math.round(seconds * o.sampleRate);
  if (length < 1) throw new Error('Nothing to export: the selected range is empty.');
  const ctx = new OfflineAudioContext(2, length, o.sampleRate);
  const mix = createMix(ctx, p, ctx.destination);
  const output = (id: string) => mix.tracks.get(id)!.input;
  scheduleAudio(ctx, p, buffers, o.from, o.to, 0, output);
  // Pattern hits are fed in a few seconds at a time: with every node of a long track in the
  // graph at once, rendering slows to a crawl.
  const cache = o.cache ?? new SoundCache();
  const window = { from: o.from, at: 0, clipBus: new Map<string, GainNode>() };
  const step = Math.min(2, Math.max(0.25, seconds / 100));
  let cursor = o.from;
  const feed = (now: number) => {
    const end = Math.min(o.to, o.from + now + 2 * step);
    if (end <= cursor) return;
    schedulePatterns(ctx, p, buffers, cache, window, cursor, end, cursor === o.from, output);
    cursor = end;
  };
  feed(0);

  // Suspension points give real progress, and a cancelled render simply never resumes.
  let cancel: (e: Error) => void = () => {};
  const cancelled = new Promise<never>((_, reject) => { cancel = reject; });
  const abort = () => cancel(new DOMException('Export cancelled', 'AbortError'));
  if (o.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
  o.signal?.addEventListener('abort', abort, { once: true });
  let failed: (e: unknown) => void = () => {};
  const failure = new Promise<never>((_, reject) => { failed = reject; });
  for (let t = step; t < seconds - 0.05; t += step) {
    ctx.suspend(t).then(() => {
      if (o.signal?.aborted) return;
      feed(t);
      o.onProgress?.(t / seconds);
      return ctx.resume();
    }).catch(failed);
  }
  const result = await Promise.race([ctx.startRendering(), cancelled, failure]);
  o.onProgress?.(1);
  return result;
}
