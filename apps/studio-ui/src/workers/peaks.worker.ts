import { buildPeaks } from '../../../../packages/audio-engine/src/peaks.ts';
onmessage = (e: MessageEvent<{ id: number; channels: Float32Array[] }>) => {
  const levels = buildPeaks(e.data.channels);
  postMessage({ id: e.data.id, levels }, { transfer: levels.map((l) => l.data.buffer) });
};
