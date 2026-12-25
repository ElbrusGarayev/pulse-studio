import { encodeWav, type EncodeOptions } from '../../../../packages/audio-engine/src/wav.ts';
onmessage = (e: MessageEvent<{ channels: Float32Array[]; options: EncodeOptions }>) => {
  try {
    const result = encodeWav(e.data.channels, e.data.options);
    postMessage({ result }, { transfer: [result.bytes] });
  } catch (err) {
    postMessage({ error: (err as Error).message });
  }
};
