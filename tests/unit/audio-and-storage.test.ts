import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as store from '../../apps/desktop/src/storage.ts';
import { decodeAiff } from '../../packages/audio-engine/src/aiff.ts';
import { decodeWav } from '../../packages/audio-engine/src/wav-decode.ts';
import { buildPeaks } from '../../packages/audio-engine/src/peaks.ts';
import { encodeWav, type BitDepth } from '../../packages/audio-engine/src/wav.ts';
import { maxDifference, positionSignal, readWav, writeTestWav } from '../helpers/audio.ts';

const signal = () => positionSignal(0.5).map((c) => Float32Array.from(c));

describe('WAV encoding', () => {
  it.each([16, 24, 32] as BitDepth[])('%i-bit round-trips exactly for 16-bit source material', (bitDepth) => {
    const src = signal();
    const { bytes, clippedSamples } = encodeWav(src, { sampleRate: 48000, bitDepth, dither: true, title: 'T' });
    const wav = readWav(Buffer.from(bytes));
    expect([wav.sampleRate, wav.bits, wav.format, wav.channels.length]).toEqual([48000, bitDepth, bitDepth === 32 ? 3 : 1, 2]);
    expect(clippedSamples).toBe(0);
    expect(maxDifference(wav.channels[0], src[0])).toBe(0);
    expect(maxDifference(wav.channels[1], src[1])).toBe(0);
  });
  it.each([16, 24, 32] as BitDepth[])('its own %i-bit files decode back bit-exactly', (bitDepth) => {
    const src = signal();
    const pcm = decodeWav(encodeWav(src, { sampleRate: 44100, bitDepth }).bytes)!;
    expect(pcm.sampleRate).toBe(44100);
    expect(maxDifference(pcm.channels[0], src[0])).toBe(0);
    expect(maxDifference(pcm.channels[1], src[1])).toBe(0);
  });
  it('leaves compressed or foreign data to the browser decoder', () => {
    expect(decodeWav(new TextEncoder().encode('ID3 not a wav file at all, padded to be long enough').buffer)).toBeNull();
  });
  it('counts clipping, and normalise removes it', () => {
    const hot = [Float32Array.from([1.5, -1.5, 0.2])];
    expect(encodeWav(hot, { sampleRate: 48000, bitDepth: 16 }).clippedSamples).toBe(2);
    const fixed = encodeWav(hot, { sampleRate: 48000, bitDepth: 16, normalize: true });
    expect(fixed.clippedSamples).toBe(0);
    expect(20 * Math.log10(fixed.peak)).toBeCloseTo(-0.3, 5);
  });
  it('dithers deterministically', () => {
    const x = [Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i) * 0.1)];
    const a = encodeWav(x, { sampleRate: 48000, bitDepth: 16, dither: true }).bytes;
    const b = encodeWav(x, { sampleRate: 48000, bitDepth: 16, dither: true }).bytes;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});

describe('AIFF and peaks', () => {
  it('reads 16-bit big-endian AIFF', () => {
    const b = Buffer.alloc(58);
    b.write('FORM', 0); b.writeUInt32BE(50, 4); b.write('AIFF', 8);
    b.write('COMM', 12); b.writeUInt32BE(18, 16); b.writeInt16BE(1, 20); b.writeUInt32BE(2, 22); b.writeInt16BE(16, 26);
    b.writeUInt16BE(16383 + 15, 28); b.writeUInt32BE(44100 * 2 ** 16, 30);
    b.write('SSND', 38); b.writeUInt32BE(12, 42); b.writeInt16BE(16384, 54); b.writeInt16BE(-32768, 56);
    const pcm = decodeAiff(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer);
    expect(pcm.sampleRate).toBe(44100);
    expect([...pcm.channels[0]]).toEqual([0.5, -1]);
  });
  it('builds a min/max pyramid', () => {
    const ch = new Float32Array(1_000_000);
    ch[500_000] = 0.9;
    ch[500_001] = -0.8;
    const levels = buildPeaks([ch]);
    expect(levels.length).toBeGreaterThan(1);
    for (const l of levels) {
      expect(Math.max(...l.data)).toBeCloseTo(0.9);
      expect(Math.min(...l.data)).toBeCloseTo(-0.8);
    }
  });
});

describe('project storage', () => {
  let root: string, dir: string;
  beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'pulse-')); dir = path.join(root, 'A.pulse'); });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('saves, reopens and keeps backups', async () => {
    const p = await store.initProjectDir(dir, 'A');
    await store.saveProject(dir, { ...p, bpm: 140 });
    expect((await store.loadProject(dir)).project.bpm).toBe(140);
    expect((await store.listSnapshots(dir)).filter((s) => s.auto)).toHaveLength(1);
  });
  it('offers autosaved work after a crash and ignores a torn autosave', async () => {
    const p = await store.initProjectDir(dir, 'A');
    await store.autosaveProject(dir, { ...p, bpm: 150 });
    expect((await store.loadProject(dir)).recovery?.bpm).toBe(150);
    await writeFile(path.join(dir, 'autosave.json'), '{"schemaVer');
    expect((await store.loadProject(dir)).recovery).toBeNull();
  });
  it('reports damaged and missing projects clearly', async () => {
    await store.initProjectDir(dir, 'A');
    await writeFile(path.join(dir, 'project.json'), 'garbage');
    await expect(store.loadProject(dir)).rejects.toThrow(/damaged/);
    await expect(store.loadProject(root)).rejects.toThrow(/No PULSE project/);
  });
  it('copies imports without touching the original and blocks path traversal', async () => {
    await store.initProjectDir(dir, 'A');
    const src = path.join(root, 'My Song.wav');
    await writeFile(src, writeTestWav(positionSignal(0.1), 48000));
    const before = await stat(src);
    const f = await store.importAudio(dir, src);
    expect(f.name).toBe('My Song');
    expect((await store.readAudio(dir, f.file)).length).toBe(before.size);
    expect((await stat(src)).mtimeMs).toBe(before.mtimeMs);
    expect((await store.importAudio(dir, src)).file).toBe(f.file);
    await expect(store.readAudio(dir, '../project.json')).rejects.toThrow(/Invalid/);
    await writeFile(path.join(root, 'x.txt'), 'x');
    await expect(store.importAudio(dir, path.join(root, 'x.txt'))).rejects.toThrow(/unsupported/);
    await writeFile(path.join(root, 'empty.wav'), '');
    await expect(store.importAudio(dir, path.join(root, 'empty.wav'))).rejects.toThrow(/empty/);
  });
  it('Save As copies audio and leaves the source project intact', async () => {
    const p = await store.initProjectDir(dir, 'A');
    const src = path.join(root, 's.wav');
    await writeFile(src, writeTestWav(positionSignal(0.1), 48000));
    const f = await store.importAudio(dir, src);
    const to = path.join(root, 'B.pulse');
    await store.copyProject(dir, to, { ...p, name: 'B' });
    expect((await store.readAudio(to, f.file)).length).toBeGreaterThan(44);
    expect((await store.loadProject(dir)).project.name).toBe('A');
    await expect(store.copyProject(dir, path.join(dir, 'in.pulse'), p)).rejects.toThrow(/inside itself/);
    await expect(store.copyProject(dir, to, p)).rejects.toThrow(/not empty/);
    expect(JSON.parse(await readFile(path.join(to, 'project.json'), 'utf8')).name).toBe('B');
  });
});
