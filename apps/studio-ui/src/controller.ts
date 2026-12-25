/** Glue between the store, the audio engine and the desktop API. */
import { AudioEngine, decodeAiff, decodeWav, encodeWav, isAiff, renderProject, SoundCache, type EncodeResult, type PeakLevel, type BitDepth } from '../../../packages/audio-engine/src/index.ts';
import { defaultKit, drumChannel, renderHit, renderNote, synthPreset } from '../../../packages/instruments/src/index.ts';
import { channelSound, fromSaved, savedCategory, rhythmPattern, RHYTHM_PRESETS, TEMPLATES, toSaved, type Hit, type SavedPattern } from '../../../packages/sequencer/src/index.ts';
import { barSeconds, createProject, gridSeconds, newId, patternSeconds, projectEnd, snapTime, type Asset, type Clip, type DrumChannel, type DrumVoice, type Pattern, type Project, type Track } from '../../../packages/project-model/src/index.ts';
import { applyCommand, createHistory, type Command } from '../../../packages/command-engine/src/index.ts';
import type { ImportResult, MenuAction, OpenResult } from '../../desktop/src/ipc-types.ts';
import TickWorker from './workers/tick.worker.ts?worker';
import PeaksWorker from './workers/peaks.worker.ts?worker';
import EncodeWorker from './workers/encode.worker.ts?worker';
import { ask, get, project, redoEdit, run, set, toast, undoEdit, useStore } from './store.ts';

const api = () => window.pulse;
export let engine: AudioEngine;
export const buffers = new Map<string, AudioBuffer>();
export const peaks = new Map<string, PeakLevel[]>();
export const missing = new Set<string>();

// ---------- frame loop (playhead, meters, clocks draw outside React) ----------
const frameListeners = new Set<() => void>();
export function onFrame(fn: () => void) { frameListeners.add(fn); return () => void frameListeners.delete(fn); }
function frame() {
  for (const fn of frameListeners) fn();
  requestAnimationFrame(frame);
}
/** What the listener hears, which lags the scheduler by the output latency. */
export const playhead = () => (engine ? Math.max(0, engine.position() - (engine.playing ? engine.ctx.outputLatency || 0 : 0)) : 0);

// ---------- audio assets ----------
const peaksWorker = new PeaksWorker();
let peakJob = 0;
const peakWaiting = new Map<number, (l: PeakLevel[]) => void>();
peaksWorker.onmessage = (e) => { peakWaiting.get(e.data.id)?.(e.data.levels); peakWaiting.delete(e.data.id); };

/**
 * PCM already at the wanted rate is copied sample for sample. Anything that needs resampling goes
 * through decodeAudioData, whose resampler is far better than an AudioBufferSourceNode's.
 */
async function decode(bytes: Uint8Array, sampleRate: number): Promise<AudioBuffer> {
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const ctx = new OfflineAudioContext(2, 1, sampleRate);
  const pcm = isAiff(data) ? decodeAiff(data) : decodeWav(data);
  if (!pcm) return ctx.decodeAudioData(data);
  if (pcm.sampleRate !== sampleRate) {
    return ctx.decodeAudioData(encodeWav(pcm.channels, { sampleRate: pcm.sampleRate, bitDepth: 32 }).bytes);
  }
  const buffer = new AudioBuffer({ length: Math.max(1, pcm.channels[0].length), numberOfChannels: pcm.channels.length, sampleRate });
  pcm.channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  return buffer;
}

function addPeaks(id: string, buffer: AudioBuffer) {
  const job = ++peakJob;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice());
  peakWaiting.set(job, (levels) => { peaks.set(id, levels); set((s) => ({ assetsVersion: s.assetsVersion + 1 })); });
  peaksWorker.postMessage({ id: job, channels }, channels.map((c) => c.buffer));
}

async function loadAsset(id: string, file: string, sampleRate: number): Promise<AudioBuffer> {
  const buffer = await decode(await api().readAudio(file), sampleRate);
  buffers.set(id, buffer);
  addPeaks(id, buffer);
  return buffer;
}

async function loadAssets(p: Project) {
  const todo = p.assets.filter((a) => !buffers.has(a.id));
  if (!todo.length) return;
  const failed: string[] = [];
  for (const [i, a] of todo.entries()) {
    set({ busy: `Loading audio ${i + 1}/${todo.length}: ${a.name}` });
    try { await loadAsset(a.id, a.file, p.sampleRate); }
    catch { missing.add(a.id); failed.push(a.name); }
  }
  set((s) => ({ busy: null, assetsVersion: s.assetsVersion + 1 }));
  engine.refresh();
  if (failed.length) toast(`Audio could not be loaded (missing or damaged): ${failed.join(', ')}`, 'error');
}

// ---------- project lifecycle ----------
export const isDirty = () => get().history.present !== get().saved;

async function show(result: OpenResult) {
  let present = result.project;
  if (result.recovery) {
    const { value } = await ask('Recover unsaved changes?', `"${result.recovery.name}" has autosaved changes that were never saved.`, [
      { label: 'Discard them', value: 'no' }, { label: 'Recover', value: 'yes', primary: true },
    ]);
    if (value === 'yes') present = result.recovery;
    else if (value === 'no') await api().discardAutosave();
  }
  if (engine) await engine.close();
  buffers.clear();
  peaks.clear();
  missing.clear();
  engine = new AudioEngine(present, buffers, { wake: new TickWorker(), silent: api().silent });
  set({
    history: createHistory(present), saved: result.project, location: result.location, untitled: result.untitled,
    ready: true, playing: false, metronome: false, selection: [], trackId: present.tracks[0]?.id ?? null, scrollX: 0, scrollY: 0, patternId: null, channelId: null,
  });
  if (result.warning) toast(result.warning, 'warn');
  await loadAssets(present);
}

const report = (e: unknown) => { set({ busy: null }); toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error'); };

export async function save(as = false): Promise<boolean> {
  const current = project();
  try {
    const result = as ? await api().saveAs(current) : await api().save(current);
    if (!result) return false;
    // Saving to a new folder may have given an untitled project its name.
    let saved = current;
    if (current.name === 'Untitled' && !result.untitled) {
      const name = result.location.split('/').pop()!.replace(/\.pulse$/, '');
      saved = { ...current, name };
      set((s) => ({ history: { ...s.history, present: s.history.present === current ? saved : { ...s.history.present, name } } }));
    }
    set({ saved, location: result.location, untitled: result.untitled });
    toast(`Saved ${result.location}`);
    return true;
  } catch (e) { report(e); return false; }
}

/** Never drops edits without being told to; "discard" takes effect only once another project is open. */
async function mayLeave(): Promise<'clean' | 'discard' | 'cancel'> {
  if (!isDirty()) return 'clean';
  const { value } = await ask('Save changes first?', `"${project().name}" has unsaved changes.`, [
    { label: 'Cancel', value: 'cancel' }, { label: 'Discard', value: 'discard' }, { label: 'Save', value: 'save', primary: true },
  ]);
  if (value === 'save') return (await save()) ? 'clean' : 'cancel';
  return value === 'discard' ? 'discard' : 'cancel';
}

async function openWith(load: () => Promise<OpenResult | null>) {
  try {
    const leave = await mayLeave();
    if (leave === 'cancel') return;
    engine.pause();
    set({ playing: false });
    const from = get().location;
    const result = await load();
    if (!result) return;
    if (leave === 'discard') {
      await api().discardAutosave('previous');
      if (result.location === from) result.recovery = null;
    }
    await show(result);
  } catch (e) { report(e); }
}
export const newProject = () => openWith(() => api().newProject());
export const openProject = () => openWith(() => api().openProject());
export const openRecent = (dir: string) => openWith(() => api().openRecent(dir));
export async function duplicateProject() {
  try {
    const result = await api().duplicate(project());
    if (result) { await show(result); toast('Now working on the duplicate.'); }
  } catch (e) { report(e); }
}
export async function createSnapshot() {
  const { value, text } = await ask('Create snapshot', 'A named copy of the arrangement you can return to.', [
    { label: 'Cancel', value: 'cancel' }, { label: 'Create', value: 'ok', primary: true },
  ], `Snapshot ${new Date().toLocaleTimeString()}`);
  if (value !== 'ok') return;
  try { await api().createSnapshot(project(), text); set((s) => ({ assetsVersion: s.assetsVersion + 1 })); toast('Snapshot created.'); } catch (e) { report(e); }
}
export async function restoreSnapshot(id: string) {
  try {
    const snap = await api().readSnapshot(id);
    // Restoring is an ordinary edit, so it can be undone.
    set((s) => ({ history: { past: [...s.history.past, s.history.present], present: { ...snap, id: s.history.present.id }, future: [], lastKey: null }, selection: [] }));
    await loadAssets(snap);
    toast('Snapshot restored. Undo returns to where you were.');
  } catch (e) { report(e); }
}

export async function boot() {
  requestAnimationFrame(frame);
  let autosaveTimer: ReturnType<typeof setTimeout> | undefined;
  let dirtyWas = false;
  useStore.subscribe((s, prev) => {
    const changed = s.history.present !== prev.history.present;
    if (changed && s.ready) engine.update(s.history.present);
    if (changed || s.saved !== prev.saved) {
      const dirty = s.history.present !== s.saved;
      if (dirty !== dirtyWas) { dirtyWas = dirty; api().setDirty(dirty); }
      clearTimeout(autosaveTimer);
      if (changed && dirty && s.ready && prev.ready) {
        autosaveTimer = setTimeout(() => api().autosave(project()).catch(() => toast('Autosave failed. Save your project.', 'error')), 1200);
      }
    }
  });
  api().onMenu(menuAction);
  window.addEventListener('keydown', onKey);
  // Test hook, only in muted development runs.
  if (api().silent) window.__pulse = { get engine() { return engine; }, buffers, store: useStore, run, seek };
  try { await show(await api().init()); } catch (e) { report(e); }
}

// ---------- import ----------
export async function addImported(result: ImportResult, target?: { trackId?: string; time: number }) {
  for (const error of result.errors) toast(error, 'error');
  let at = target?.time ?? 0;
  for (const f of result.files) {
    set({ busy: `Importing ${f.name}` });
    let buffer: AudioBuffer;
    try {
      buffer = buffers.get(f.id) ?? (await loadAsset(f.id, f.file, project().sampleRate));
    } catch {
      toast(`${f.name}: could not decode. The file may be damaged.`, 'error');
      continue;
    }
    const asset: Asset = { id: f.id, file: f.file, name: f.name, duration: buffer.duration, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels };
    const p = project();
    const commands: Command[] = [{ type: 'AddAsset', asset }];
    let trackId = target?.trackId ?? p.tracks.find((t) => !t.clips.length)?.id;
    if (!trackId) {
      trackId = newId();
      commands.push({ type: 'CreateTrack', id: trackId, name: f.name.slice(0, 40) });
    } else if (/^Audio \d+$/.test(p.tracks.find((t) => t.id === trackId)!.name)) {
      commands.push({ type: 'SetTrack', trackId, patch: { name: f.name.slice(0, 40) } });
    }
    const clipId = newId();
    commands.push({ type: 'AddAudioClip', id: clipId, trackId, assetId: f.id, start: at });
    run(commands);
    set({ selection: [clipId], trackId });
    if (target?.trackId) at += asset.duration;
  }
  set({ busy: null });
}
export const importDialog = () => api().pickAudio().then((r) => addImported(r)).catch(report);
export const importDropped = (files: File[], target: { trackId?: string; time: number }) => api().importFiles(files).then((r) => addImported(r, target)).catch(report);

export function placeAsset(assetId: string, target: { trackId?: string; time: number }) {
  const commands: Command[] = [];
  let trackId = target.trackId;
  if (!trackId) { trackId = newId(); commands.push({ type: 'CreateTrack', id: trackId }); }
  commands.push({ type: 'AddAudioClip', trackId, assetId, start: target.time });
  run(commands);
}

let preview: AudioBufferSourceNode | null = null;
const stopPreview = () => { preview?.stop(); preview = null; };
export function previewAsset(assetId: string) {
  const was = preview;
  preview?.stop();
  preview = null;
  if (was && was.buffer === buffers.get(assetId)) return;
  const buffer = buffers.get(assetId);
  if (!buffer || api().silent) return;
  void engine.ctx.resume();
  const node = engine.ctx.createBufferSource();
  node.buffer = buffer;
  node.connect(engine.ctx.destination);
  node.start();
  node.onended = () => { if (preview === node) preview = null; };
  preview = node;
}

// ---------- transport ----------
export async function togglePlay() {
  if (!get().ready) return;
  if (engine.playing) engine.pause();
  else {
    try { await engine.play(); } catch (e) { return toast(`Audio output unavailable: ${(e as Error).message}`, 'error'); }
  }
  set({ playing: engine.playing });
}
export function stop() { engine.stop(); set({ playing: false }); }
export const seek = (t: number) => engine.seek(t);
export const jumpBars = (n: number) => seek(Math.max(0, (Math.round(engine.position() / barSeconds(project())) + n) * barSeconds(project())));
export function toggleMetronome() { const on = !get().metronome; engine.setMetronome(on); set({ metronome: on }); }
export const toggleLoop = () => run({ type: 'SetLoop', patch: { enabled: !project().loop.enabled } });

const taps: number[] = [];
export function tapTempo() {
  const now = performance.now();
  if (taps.length && now - taps.at(-1)! > 2000) taps.length = 0;
  taps.push(now);
  if (taps.length > 8) taps.shift();
  if (taps.length >= 3) run({ type: 'SetProjectTempo', bpm: Math.round((60000 * (taps.length - 1)) / (now - taps[0]) * 10) / 10 }, 'tap');
}

// ---------- tracks and patterns ----------
export function addAudioTrack() {
  const id = newId();
  run({ type: 'CreateTrack', id });
  set({ trackId: id });
}
export function addDrumTrack() {
  const channels = defaultKit();
  const id = newId();
  const preset = RHYTHM_PRESETS[0];
  const pattern = rhythmPattern(channels, preset.name, preset.lanes, preset.swing);
  run([{ type: 'CreateTrack', id, name: 'Drums', kind: 'drum', channels }, { type: 'CreatePattern', pattern }]);
  addClipFor(id, pattern);
  set({ tab: 'drums' });
}
export function addSynthTrack(preset: string) {
  const id = newId();
  run({ type: 'CreateTrack', id, name: preset, kind: 'synth', synth: synthPreset(preset), volumeDb: -9 });
  newPatternClip(id);
}

/** Puts a clip for `pattern` on the track: at the playhead's bar, or after what is already there. */
function addClipFor(trackId: string, pattern: Pattern, at?: number) {
  const p = project();
  const track = p.tracks.find((t) => t.id === trackId)!;
  const bar = barSeconds(p);
  let start = at ?? Math.floor(engine.position() / bar + 1e-6) * bar;
  const length = (pattern.type === 'drum' ? pattern.length / 4 : pattern.length) * (60 / p.bpm);
  for (const c of [...track.clips].sort((a, b) => a.start - b.start)) {
    if (c.start < start + length - 1e-6 && c.start + c.duration > start + 1e-6) start = Math.ceil((c.start + c.duration) / bar - 1e-6) * bar;
  }
  const clipId = newId();
  run({ type: 'AddPatternClip', id: clipId, trackId, patternId: pattern.id, start });
  set({ selection: [clipId], trackId, patternId: pattern.id });
}

export function newPatternClip(trackId: string, at?: number) {
  const p = project();
  const track = p.tracks.find((t) => t.id === trackId);
  if (!track || track.kind === 'audio') return;
  const type = track.kind === 'drum' ? 'drum' : 'notes';
  const n = p.patterns.filter((x) => x.type === type).length + 1;
  const pattern: Pattern = type === 'drum'
    ? { id: newId(), type, name: `Beat ${n}`, length: 16, swing: 0, lanes: {} }
    : { id: newId(), type, name: `Melody ${n}`, length: 4, notes: [] };
  run({ type: 'CreatePattern', pattern });
  addClipFor(trackId, pattern, at);
  set({ tab: type === 'drum' ? 'drums' : 'piano' });
}

/** The track and pattern the pattern editors work on: the selected clip first. */
export function activePattern(kind: 'drum' | 'synth'): { track: Track; pattern: Pattern | null; clip: Clip | null } | null {
  const p = project();
  const { selection, trackId, patternId } = get();
  const picked = selection.length === 1 ? clipById(p, selection[0]) : null;
  if (picked?.track.kind === kind) return { track: picked.track, clip: picked.clip, pattern: p.patterns.find((x) => x.id === picked.clip.patternId) ?? null };
  const track = p.tracks.find((t) => t.id === trackId && t.kind === kind) ?? p.tracks.find((t) => t.kind === kind);
  if (!track) return null;
  const type = kind === 'drum' ? 'drum' : 'notes';
  const own = track.clips.map((c) => c.patternId);
  const pattern = p.patterns.find((x) => x.id === patternId && x.type === type) ?? p.patterns.find((x) => own.includes(x.id)) ?? p.patterns.find((x) => x.type === type) ?? null;
  return { track, pattern, clip: null };
}

export function openClipEditor(clipId: string) {
  const found = clipById(project(), clipId);
  if (!found) return;
  set((s) => ({
    selection: [clipId], trackId: found.track.id, patternId: found.clip.patternId ?? s.patternId,
    tab: found.track.kind === 'drum' ? 'drums' : found.track.kind === 'synth' ? 'piano' : 'editor',
    panels: { ...s.panels, bottom: true },
  }));
}

// ---------- pattern library ----------
export async function savePattern(patternId: string, trackId: string) {
  const p = project();
  const pattern = p.patterns.find((x) => x.id === patternId);
  const track = p.tracks.find((t) => t.id === trackId);
  if (!pattern || !track) return;
  const empty = pattern.type === 'notes' ? !pattern.notes.length : !Object.values(pattern.lanes).some((l) => l.steps.some(Boolean));
  if (empty) return toast('The pattern is empty. Add some notes or steps first.', 'warn');
  const answer = await ask('Save pattern', 'It will be available in every project, under Patterns.', [{ label: 'Cancel', value: 'no' }, { label: 'Save', value: 'ok', primary: true }], pattern.name);
  const name = answer.text.trim().slice(0, 60);
  if (answer.value !== 'ok' || !name) return;
  try {
    const saved = toSaved(pattern, track, p.key, name);
    const same = (await api().patternList()).find((x) => x.name === name && x.type === saved.type);
    if (same) {
      const replace = await ask('Replace saved pattern?', `A saved pattern called "${name}" already exists.`, [{ label: 'Cancel', value: 'no' }, { label: 'Replace', value: 'yes', primary: true }]);
      if (replace.value !== 'yes') return;
      saved.id = same.id;
    }
    await api().patternSave(saved);
    set((s) => ({ patternsVersion: s.patternsVersion + 1 }));
    toast(`Saved "${name}" to your patterns.`);
  } catch (e) { report(e); }
}

/** Places a pattern of this project (shared, not copied) on a track that can play it. */
export function placeProjectPattern(patternId: string, target: { trackId?: string; time?: number }) {
  const p = project();
  const pattern = p.patterns.find((x) => x.id === patternId);
  if (!pattern) return;
  const kind = pattern.type === 'drum' ? 'drum' : 'synth';
  const usable = (id?: string | null) => p.tracks.find((t) => t.id === id && t.kind === kind);
  // A dropped pattern stays where it was dropped; the button uses the track being worked on.
  const track = target.time === undefined ? usable(target.trackId) ?? usable(get().trackId) ?? p.tracks.find((t) => t.kind === kind) : usable(target.trackId);
  if (track) return addClipFor(track.id, pattern, target.time);
  const source = p.tracks.find((t) => t.kind === kind && t.clips.some((c) => c.patternId === patternId));
  const id = newId();
  run(kind === 'drum'
    ? { type: 'CreateTrack', id, name: 'Drums', kind, channels: source?.channels ?? defaultKit() }
    : { type: 'CreateTrack', id, name: pattern.name, kind, synth: { ...(source?.synth ?? synthPreset('Init')) }, volumeDb: -9 });
  addClipFor(id, pattern, target.time);
}

/** Copies a built-in or saved pattern into the project and places it. */
export function insertSavedPattern(saved: SavedPattern, target: { trackId?: string; time?: number }) {
  const p = project();
  const kind = saved.type === 'drum' ? 'drum' : 'synth';
  const usable = (id?: string | null) => p.tracks.find((t) => t.id === id && t.kind === kind);
  // A single drum part gets a track of its own name ("Kick", "Hi-hats"), so that parts play together
  // instead of queueing up one after another on the beat's track.
  const category = savedCategory(saved);
  const part = saved.type === 'drum' && category !== 'Full beats' ? category : null;
  const preferred = () => (part ? p.tracks.find((t) => t.kind === kind && t.name === part) : usable(target.trackId) ?? usable(get().trackId) ?? p.tracks.find((t) => t.kind === kind));
  const track = target.time === undefined ? preferred() : usable(target.trackId);
  const { pattern, added } = fromSaved(saved, { key: p.key, channels: track?.channels });
  const taken = new Set(p.patterns.map((x) => x.name));
  for (let n = 2; taken.has(pattern.name); n++) pattern.name = `${saved.name} ${n}`;
  const id = track?.id ?? newId();
  const commands: Command[] = [];
  if (!track) {
    commands.push(saved.type === 'drum'
      ? { type: 'CreateTrack', id, name: part ?? 'Drums', kind: 'drum', channels: added }
      : { type: 'CreateTrack', id, name: saved.name.split(' · ')[0], kind: 'synth', synth: { ...saved.synth }, volumeDb: -9 });
  } else for (const channel of added) commands.push({ type: 'AddDrumChannel', trackId: id, channel });
  commands.push({ type: 'CreatePattern', pattern });
  run(commands);
  addClipFor(id, pattern, target.time);
  set({ tab: kind === 'drum' ? 'drums' : 'piano' });
}

/** Plays a pattern once, on its own, without adding anything to the project. Click again to stop. */
let auditioned = '';
export async function previewPattern(saved: SavedPattern) {
  const was = preview;
  preview?.stop();
  preview = null;
  if (was && auditioned === saved.id) return;
  auditioned = saved.id;
  try {
    const base = { ...createProject('preview'), bpm: project().bpm, key: project().key };
    const { pattern, added } = fromSaved(saved, { key: base.key });
    const trackId = newId();
    const temp = ([
      saved.type === 'drum' ? { type: 'CreateTrack', id: trackId, kind: 'drum', channels: added } : { type: 'CreateTrack', id: trackId, kind: 'synth', synth: saved.synth, volumeDb: -9 },
      { type: 'CreatePattern', pattern },
      { type: 'AddPatternClip', trackId, patternId: pattern.id, start: 0 },
    ] as Command[]).reduce(applyCommand, base);
    const buffer = await renderProject(temp, new Map(), { from: 0, to: patternSeconds(temp, pattern), tail: 0.5, sampleRate: temp.sampleRate, cache: new SoundCache() });
    if (auditioned !== saved.id || api().silent) return;
    await engine.ctx.resume();
    stopPreview();
    const node = engine.ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(engine.ctx.destination);
    node.start();
    node.onended = () => { if (preview === node) preview = null; };
    preview = node;
  } catch (e) { report(e); }
}

// ---------- auditioning ----------
const audition = (track: Track, key: string, sample: string | null, render: Hit['render'], gain: number, pan = 0) => {
  if (api().silent) return;
  engine.audition(track.id, { clip: null as never, time: 0, key, sampleAssetId: sample, render, gain, pan, span: 0, stopAt: null });
};
export const auditionDrum = (track: Track, c: DrumChannel, velocity = 0.85) =>
  audition(track, channelSound(c), c.sampleAssetId, (sr, sample) => renderHit(c, sr, sample), 10 ** (c.volumeDb / 20) * velocity ** 1.5, c.pan);
export function auditionNote(track: Track, pitch: number, length = 0.35) {
  const s = track.synth!;
  audition(track, `${JSON.stringify(s)}|${pitch}|${length}|audition`, null, (sr) => renderNote(s, { pitch, length, velocity: 0.8, from: null }, sr), 1);
}

// ---------- project audio from the app itself ----------
/** Adds WAV bytes the app produced to the project as an ordinary asset. */
async function assetFromFile(f: { id: string; file: string; name: string }): Promise<string> {
  const known = project().assets.find((a) => a.id === f.id);
  if (known) return known.id;
  const buffer = buffers.get(f.id) ?? (await loadAsset(f.id, f.file, project().sampleRate));
  run({ type: 'AddAsset', asset: { id: f.id, file: f.file, name: f.name, duration: buffer.duration, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels } });
  return f.id;
}
const wavOf = (channels: Float32Array[], sampleRate: number) => encodeWav(channels, { sampleRate, bitDepth: 32 }).bytes;
export const factorySound = (voice: DrumVoice) => renderHit(drumChannel(voice, { drive: 0, release: 0 }), project().sampleRate)[0];

export type LibraryRef = { factory: DrumVoice } | { sample: string };
export async function assetFor(ref: LibraryRef, name: string): Promise<string> {
  if ('sample' in ref) return assetFromFile(await api().libraryUse(ref.sample));
  return assetFromFile(await api().addProjectAudio(name, wavOf([factorySound(ref.factory)], project().sampleRate)));
}

export async function dropLibrary(ref: LibraryRef, name: string, target: { trackId?: string; time: number }) {
  try {
    const track = project().tracks.find((t) => t.id === target.trackId);
    const assetId = await assetFor(ref, name);
    placeAsset(assetId, { trackId: track?.kind === 'audio' ? track.id : undefined, time: target.time });
  } catch (e) { report(e); }
}

export async function previewLibrary(ref: LibraryRef) {
  if (api().silent) return;
  try {
    await engine.ctx.resume();
    let buffer: AudioBuffer;
    if ('factory' in ref) {
      const data = factorySound(ref.factory);
      buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: project().sampleRate });
      buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    } else buffer = await decode(await api().libraryRead(ref.sample), project().sampleRate);
    preview?.stop();
    const node = engine.ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(engine.ctx.destination);
    node.start();
    preview = node;
  } catch (e) { report(e); }
}

export const decodeAt = (bytes: Uint8Array) => decode(bytes, project().sampleRate);

/** Cuts the audible part of an audio clip into the sample library. */
export async function extractSample(clipId: string) {
  const found = clipById(project(), clipId);
  const buffer = found?.clip.assetId ? buffers.get(found.clip.assetId) : undefined;
  if (!found || !buffer) return;
  const from = Math.round(found.clip.offset * buffer.sampleRate);
  const to = Math.min(buffer.length, from + Math.round(found.clip.duration * buffer.sampleRate));
  if (to - from > buffer.sampleRate * 120) return toast('Samples are limited to two minutes. Trim the clip first.', 'warn');
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice(from, to));
  try {
    const r = await api().libraryAddWav(`${found.clip.name} ${formatStamp(found.clip.offset)}`, wavOf(channels, buffer.sampleRate));
    toast(r.added ? 'Saved to the sample library.' : 'That sample is already in the library.');
    set((s) => ({ assetsVersion: s.assetsVersion + 1 }));
  } catch (e) { report(e); }
}
const formatStamp = (t: number) => `${Math.floor(t / 60)}m${String(Math.floor(t % 60)).padStart(2, '0')}s`;

export async function newFromTemplate(id: string) {
  const template = TEMPLATES.find((t) => t.id === id)!;
  await openWith(() => api().newProject());
  // A cancelled "save changes?" leaves the old project open; only fill a fresh one.
  if (!get().untitled || project().tracks.some((t) => t.clips.length)) return;
  set({ busy: `Building ${template.name}` });
  await new Promise((r) => setTimeout(r, 30));
  const built = { ...template.build(), id: project().id };
  set({ history: createHistory(built), busy: null, trackId: built.tracks[0].id, pxPerSec: 5 });
}

// ---------- editing ----------
export const clipById = (p: Project, id: string) => {
  for (const [trackIndex, track] of p.tracks.entries()) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { trackIndex, track, clip };
  }
  return null;
};
const selected = () => get().selection.map((id) => clipById(project(), id)).filter((x) => x !== null);

export function splitAtPlayhead() {
  const t = engine.position();
  const p = project();
  const under = (c: Clip) => t > c.start && t < c.start + c.duration;
  let ids = selected().filter((s) => under(s.clip)).map((s) => s.clip.id);
  if (!ids.length) ids = p.tracks.filter((tr) => !get().trackId || tr.id === get().trackId).flatMap((tr) => tr.clips.filter(under).map((c) => c.id));
  if (!ids.length) return toast('Put the playhead inside a clip to split it.', 'warn');
  run({ type: 'SplitClips', clipIds: ids, time: t });
}
export function deleteSelection() {
  if (get().selection.length) { run({ type: 'DeleteClips', clipIds: get().selection }); set({ selection: [] }); }
}
export function copySelection() {
  const items = selected();
  if (items.length) set({ clipboard: items.map((s) => ({ trackIndex: s.trackIndex, clip: { ...s.clip } })) });
}
export function paste() {
  const { clipboard, trackId } = get();
  if (!clipboard.length) return;
  const p = project();
  const from = Math.min(...clipboard.map((c) => c.clip.start));
  const topSource = Math.min(...clipboard.map((c) => c.trackIndex));
  const topTarget = Math.max(0, p.tracks.findIndex((t) => t.id === trackId));
  const at = snapTime(p, get().grid, engine.position());
  const fits = (t: Track | undefined, c: Clip) => !!t && (c.assetId ? t.kind === 'audio' : t.kind === (p.patterns.find((x) => x.id === c.patternId)?.type === 'drum' ? 'drum' : 'synth'));
  const clips = clipboard.flatMap((c) => {
    // Fall back to the track it was copied from when the target cannot hold this kind of clip.
    const wanted = p.tracks[Math.min(p.tracks.length - 1, topTarget + c.trackIndex - topSource)];
    const track = fits(wanted, c.clip) ? wanted : p.tracks.find((t, i) => i >= c.trackIndex && fits(t, c.clip)) ?? p.tracks.find((t) => fits(t, c.clip));
    return track ? [{ trackId: track.id, clip: { ...c.clip, id: newId(), start: at + (c.clip.start - from) } }] : [];
  });
  run({ type: 'InsertClips', clips });
  set({ selection: clips.map((c) => c.clip.id) });
}
export const duplicateSelection = () => get().selection.length && run({ type: 'DuplicateClips', clipIds: get().selection });
export const selectAll = () => set({ selection: project().tracks.flatMap((t) => t.clips.map((c) => c.id)) });

export function normalizeClip(clipId: string) {
  const found = clipById(project(), clipId);
  const buffer = found?.clip.assetId ? buffers.get(found.clip.assetId) : undefined;
  if (!found || !buffer) return;
  const from = Math.floor(found.clip.offset * buffer.sampleRate);
  const to = Math.min(buffer.length, Math.ceil((found.clip.offset + found.clip.duration) * buffer.sampleRate));
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(d[i]));
  }
  if (peak === 0) return toast('This clip is silent.', 'warn');
  run({ type: 'SetClip', clipId, patch: { gainDb: -0.3 - 20 * Math.log10(peak) } });
}
export function crossfadeSelection() {
  const ids = get().selection;
  if (ids.length !== 2) return toast('Select two overlapping clips on one track.', 'warn');
  run({ type: 'Crossfade', clipIds: [ids[0], ids[1]] });
}
export function loopSelection() {
  const items = selected();
  if (!items.length) return;
  run({ type: 'SetLoop', patch: { enabled: true, start: Math.min(...items.map((s) => s.clip.start)), end: Math.max(...items.map((s) => s.clip.start + s.clip.duration)) } });
}
export function addMarker(time = engine.position()) {
  void ask('Add marker', '', [{ label: 'Cancel', value: 'cancel' }, { label: 'Add', value: 'ok', primary: true }], 'Drop').then(({ value, text }) => {
    if (value === 'ok' && text.trim()) run({ type: 'AddMarker', time, name: text.trim().slice(0, 40) });
  });
}

// ---------- export ----------
export interface ExportSettings { range: 'all' | 'loop'; source: 'mix' | 'track'; sampleRate: number; bitDepth: BitDepth; normalize: boolean; dither: boolean; masterEffects: boolean; tail: boolean; }
let exportAbort: AbortController | null = null;
export const cancelExport = () => exportAbort?.abort();

export async function exportAudio(s: ExportSettings, onProgress: (label: string, fraction: number) => void): Promise<boolean> {
  let p = project();
  let suffix = '';
  if (s.source === 'track') {
    const t = p.tracks.find((x) => x.id === get().trackId);
    if (!t) { toast('Select a track to export.', 'warn'); return false; }
    p = { ...p, tracks: [{ ...t, mute: false, solo: false }] };
    suffix = ` - ${t.name}`;
  }
  if (!s.masterEffects) p = { ...p, masterEffects: [] };
  const from = s.range === 'loop' ? p.loop.start : 0;
  const to = s.range === 'loop' ? p.loop.end : projectEnd(p);
  if (to - from <= 0) { toast('Nothing to export: the range is empty.', 'warn'); return false; }
  const target = await api().chooseExport(`${p.name}${suffix}.wav`);
  if (!target) return false;

  const abort = (exportAbort = new AbortController());
  const check = () => { if (abort.signal.aborted) throw new DOMException('Export cancelled', 'AbortError'); };
  try {
    // Re-decode when the export rate differs: the browser's decoder resamples far better than playback does.
    let source: ReadonlyMap<string, AudioBuffer> = buffers;
    const used = new Set(p.tracks.flatMap((t) => [...t.clips.map((c) => c.assetId), ...(t.channels ?? []).map((c) => c.sampleAssetId)]).filter((x): x is string => !!x));
    const lost = p.assets.filter((a) => used.has(a.id) && !buffers.has(a.id));
    if (lost.length) throw new Error(`Cannot export: audio is missing or still loading (${lost.map((a) => a.name).join(', ')}).`);
    if (s.sampleRate !== p.sampleRate) {
      const map = new Map<string, AudioBuffer>();
      for (const [i, a] of p.assets.filter((x) => used.has(x.id)).entries()) {
        check();
        onProgress('Resampling source audio', i / used.size);
        map.set(a.id, await decode(await api().readAudio(a.file), s.sampleRate));
      }
      source = map;
    }
    onProgress('Synthesizing instruments', 0);
    await new Promise((r) => setTimeout(r, 30));
    // A few seconds of room for reverbs, echoes and releases; trailing silence is trimmed below.
    const tail = s.tail ? 6 : 0;
    const rendered = await renderProject(p, source, { from, to, sampleRate: s.sampleRate, tail, cache: new SoundCache(), signal: abort.signal, onProgress: (f) => onProgress('Rendering', f) });
    let frames = Math.round((to - from) * s.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = rendered.getChannelData(c);
      for (let i = d.length - 1; i >= frames; i--) if (Math.abs(d[i]) > 1e-4) { frames = i + 1; break; }
    }
    check();
    onProgress('Encoding', 1);
    const channels = [rendered.getChannelData(0).slice(0, frames), rendered.getChannelData(1).slice(0, frames)];
    const result = await new Promise<EncodeResult>((resolve, reject) => {
      const worker = new EncodeWorker();
      const onAbort = () => { worker.terminate(); reject(new DOMException('Export cancelled', 'AbortError')); };
      abort.signal.addEventListener('abort', onAbort, { once: true });
      worker.onmessage = (e) => { worker.terminate(); e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.result); };
      worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message)); };
      worker.postMessage({ channels, options: { sampleRate: s.sampleRate, bitDepth: s.bitDepth, normalize: s.normalize, dither: s.dither, title: p.name, artist: p.artist } }, channels.map((c) => c.buffer));
    });
    check();
    onProgress('Writing file', 1);
    const size = result.bytes.byteLength;
    await api().writeExport(target.token, result.bytes);
    // Export history is a record, not an edit, so it bypasses undo.
    const record = { at: new Date().toISOString(), file: target.path, format: `WAV ${s.bitDepth === 32 ? '32f' : s.bitDepth}`, sampleRate: s.sampleRate, duration: frames / s.sampleRate };
    set((st) => ({ history: { ...st.history, present: { ...st.history.present, exports: [...st.history.present.exports.slice(-49), record] } } }));
    const peakDb = result.peak > 0 ? (20 * Math.log10(result.peak)).toFixed(1) : '-inf';
    if (result.clippedSamples) toast(`Exported with ${result.clippedSamples} clipped samples (peak +${peakDb} dBFS). Lower the master or turn on Normalize.`, 'warn');
    else toast(`Exported ${(frames / s.sampleRate).toFixed(1)} s, peak ${peakDb} dBFS, ${(size / 1e6).toFixed(1)} MB: ${target.path}`);
    return true;
  } catch (e) {
    if ((e as Error).name === 'AbortError') toast('Export cancelled. No file was written.', 'warn');
    else report(e);
    return false;
  } finally { exportAbort = null; }
}

// ---------- menu and keyboard ----------
/** A focused pattern editor takes the edit commands before the timeline does. */
export const editorFocus: { handle: ((action: MenuAction) => boolean) | null } = { handle: null };

const inTextField = () => {
  const el = document.activeElement as HTMLInputElement | null;
  return !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['range', 'checkbox'].includes(el.type)));
};

export function menuAction(action: MenuAction) {
  if (action === 'saveAndClose') return void save().then((ok) => ok && api().closeWindow());
  if (!get().ready || get().dialog || get().exportOpen) {
    // Text editing must keep working inside dialogs.
    if (inTextField() && ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(action)) document.execCommand(action);
    return;
  }
  if (inTextField() && ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(action)) return void document.execCommand(action);
  if (editorFocus.handle?.(action)) return;
  const actions: Record<Exclude<MenuAction, 'saveAndClose'>, () => unknown> = {
    new: newProject, open: openProject, save: () => save(), saveAs: () => save(true), duplicateProject, snapshot: createSnapshot,
    import: importDialog, export: () => set({ exportOpen: true }),
    undo: undoEdit, redo: redoEdit,
    cut: () => { copySelection(); deleteSelection(); }, copy: copySelection, paste, duplicate: duplicateSelection,
    split: splitAtPlayhead, selectAll, toggleLoop,
  };
  actions[action]();
}

function onKey(e: KeyboardEvent) {
  const s = get();
  if (e.key === 'Escape') { s.dialog?.resolve(null, ''); set({ menu: null, selection: [] }); return; }
  if (!s.ready || s.dialog || s.exportOpen || e.metaKey || e.ctrlKey) return;
  const el = e.target as HTMLInputElement;
  if (el.tagName === 'SELECT' || inTextField()) return;
  const p = project();
  if (e.code === 'Space') { e.preventDefault(); void togglePlay(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); }
  else if (e.key === 'Home') stop();
  else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && el.tagName !== 'INPUT') {
    e.preventDefault();
    const step = (gridSeconds(p, s.grid) || 0.01) * (e.key === 'ArrowLeft' ? -1 : 1);
    const items = selected();
    if (items.length) {
      const by = Math.max(step, -Math.min(...items.map((x) => x.clip.start)));
      run({ type: 'MoveClips', moves: items.map((x) => ({ clipId: x.clip.id, start: x.clip.start + by })) });
    } else seek(Math.max(0, engine.position() + step));
  } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && el.tagName !== 'INPUT') {
    e.preventDefault();
    const d = e.key === 'ArrowUp' ? -1 : 1;
    const items = selected();
    if (items.length) {
      if (items.every((x) => p.tracks[x.trackIndex + d])) run({ type: 'MoveClips', moves: items.map((x) => ({ clipId: x.clip.id, start: x.clip.start, trackId: p.tracks[x.trackIndex + d].id })) });
    } else {
      const i = p.tracks.findIndex((t) => t.id === s.trackId);
      set({ trackId: p.tracks[Math.min(p.tracks.length - 1, Math.max(0, i + d))]?.id ?? null });
    }
  }
}
