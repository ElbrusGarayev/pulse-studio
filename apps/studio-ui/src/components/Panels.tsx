import { useEffect, useRef, useState } from 'react';
import { formatBars, formatClock, TRACK_COLORS } from '../../../../packages/project-model/src/index.ts';
import { clipById, crossfadeSelection, extractSample, normalizeClip, openClipEditor } from '../controller.ts';
import { DrumSequencer } from './DrumSequencer.tsx';
import { PianoRoll } from './PianoRoll.tsx';
import { InstrumentPanel } from './Instrument.tsx';
import { EffectsPanel } from './Effects.tsx';
import { run, set, useProject, useStore } from '../store.ts';
import { drawWave } from './Timeline.tsx';
import { Commit, formatDb, formatPan, Meter } from './widgets.tsx';

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="flex items-center justify-between gap-2"><span className="label shrink-0">{label}</span><span className="flex min-w-0 justify-end">{children}</span></label>
);

function ClipProps({ id }: { id: string }) {
  const p = useProject();
  const found = clipById(p, id);
  if (!found) return null;
  const { clip } = found;
  const patch = (v: Parameters<typeof run>[0]) => run(v);
  const asset = p.assets.find((a) => a.id === clip.assetId);
  return (
    <div className="flex flex-col gap-1.5" data-testid="clip-props">
      <Row label="Name"><Commit className="w-32" value={clip.name} onCommit={(v) => v.trim() && patch({ type: 'SetClip', clipId: id, patch: { name: v.trim() } })} /></Row>
      <Row label="Start"><span className="num">{formatBars(p, clip.start)} · {formatClock(clip.start)}</span></Row>
      <Row label="Length"><span className="num" data-testid="clip-length">{formatClock(clip.duration)}</span></Row>
      <Row label={asset ? 'Source at' : 'Pattern at'}><span className="num">{formatClock(clip.offset)}</span></Row>
      <Row label="Gain dB"><Commit className="num w-20" data-testid="clip-gain" value={Number(clip.gainDb.toFixed(2))} onCommit={(v) => patch({ type: 'SetClip', clipId: id, patch: { gainDb: Number(v) } })} /></Row>
      <Row label="Fade in s"><Commit className="num w-20" data-testid="fade-in" value={Number(clip.fadeIn.toFixed(3))} onCommit={(v) => patch({ type: 'SetClip', clipId: id, patch: { fadeIn: Math.max(0, Number(v)) } })} /></Row>
      <Row label="Fade out s"><Commit className="num w-20" data-testid="fade-out" value={Number(clip.fadeOut.toFixed(3))} onCommit={(v) => patch({ type: 'SetClip', clipId: id, patch: { fadeOut: Math.max(0, Number(v)) } })} /></Row>
      {asset ? (
        <>
          <Row label="Source"><span className="truncate text-dim" title={asset.name}>{asset.name} · {asset.channels} ch</span></Row>
          <button className="btn" onClick={() => normalizeClip(id)}>Normalize to -0.3 dBFS</button>
          <button className="btn" data-testid="extract-sample" onClick={() => void extractSample(id)}>Save to sample library</button>
        </>
      ) : <button className="btn" onClick={() => openClipEditor(id)}>Edit pattern</button>}
    </div>
  );
}

export function Inspector() {
  const p = useProject();
  const selection = useStore((s) => s.selection);
  const trackId = useStore((s) => s.trackId);
  const location = useStore((s) => s.location);
  const untitled = useStore((s) => s.untitled);
  const track = p.tracks.find((t) => t.id === trackId);
  return (
    <aside className="flex w-60 shrink-0 flex-col gap-3 overflow-y-auto border-l border-line bg-bg2 p-2">
      {selection.length === 1 && <section><div className="label mb-1 !text-accent">Clip</div><ClipProps id={selection[0]} /></section>}
      {selection.length > 1 && (
        <section className="flex flex-col gap-1.5">
          <div className="label !text-accent">{selection.length} clips selected</div>
          {selection.length === 2 && <button className="btn" onClick={crossfadeSelection}>Crossfade overlap</button>}
        </section>
      )}
      {track && (
        <section className="flex flex-col gap-1.5">
          <div className="label !text-accent">Track</div>
          <Row label="Name"><Commit className="w-32" value={track.name} onCommit={(v) => v.trim() && run({ type: 'SetTrack', trackId: track.id, patch: { name: v.trim() } })} /></Row>
          <Row label="Color">
            <span className="flex gap-1">{TRACK_COLORS.map((c) => <button key={c} type="button" title={c} className="h-4 w-4 rounded-sm" style={{ background: c, outline: c === track.color ? '1px solid #e8eaf0' : 'none' }} onClick={() => run({ type: 'SetTrack', trackId: track.id, patch: { color: c } })} />)}</span>
          </Row>
          <Row label="Volume"><span className="num">{formatDb(track.volumeDb)} dB</span></Row>
          <Row label="Pan"><span className="num">{formatPan(track.pan)}</span></Row>
          <Row label="Clips"><span className="num">{track.clips.length}</span></Row>
        </section>
      )}
      <section className="flex flex-col gap-1.5">
        <div className="label !text-accent">Project</div>
        <Row label="Name"><Commit className="w-32" data-testid="project-name" value={p.name} onCommit={(v) => v.trim() && run({ type: 'SetProjectInfo', patch: { name: v.trim().slice(0, 80) } })} /></Row>
        <Row label="Artist"><Commit className="w-32" value={p.artist} onCommit={(v) => run({ type: 'SetProjectInfo', patch: { artist: v.slice(0, 80) } })} /></Row>
        <Row label="Rate"><span className="num">{p.sampleRate / 1000} kHz</span></Row>
        <div className="break-all text-[10px] text-dim" data-testid="location">{untitled ? 'Not saved yet (autosaved in the app data folder)' : location}</div>
      </section>
      {p.exports.length > 0 && (
        <section>
          <div className="label mb-1">Exports</div>
          {p.exports.slice(-5).reverse().map((e) => <div key={e.at} className="truncate text-[10px] text-dim" title={e.file}>{e.file.split('/').pop()} · {e.format} · {e.sampleRate / 1000}k</div>)}
        </section>
      )}
    </aside>
  );
}

function Strip({ id }: { id: string | 'master' }) {
  const p = useProject();
  const track = p.tracks.find((t) => t.id === id);
  const selected = useStore((s) => s.trackId === id);
  const volume = track ? track.volumeDb : p.masterVolumeDb;
  const setVolume = (v: number) => run(track ? { type: 'SetTrack', trackId: id, patch: { volumeDb: v } } : { type: 'SetMasterVolume', volumeDb: v }, `vol-${id}`);
  return (
    <div data-testid={track ? 'strip' : 'master-strip'} className={`flex w-20 shrink-0 flex-col items-center gap-1 border-r border-line px-1 py-1 ${selected ? 'bg-panel' : ''}`} onPointerDown={() => track && set({ trackId: id })}>
      <div className="w-full truncate border-t-2 pt-0.5 text-center" style={{ borderColor: track?.color ?? '#e8eaf0' }} title={track?.name ?? 'Master'}>{track?.name ?? 'Master'}</div>
      {track ? (
        <>
          <input type="range" className="w-full" min={-1} max={1} step={0.01} value={track.pan} aria-label="Pan" onChange={(e) => run({ type: 'SetTrack', trackId: id, patch: { pan: Number(e.target.value) } }, `pan-${id}`)} onDoubleClick={() => run({ type: 'SetTrack', trackId: id, patch: { pan: 0 } })} />
          <div className="num text-[10px] text-dim">{formatPan(track.pan)}</div>
          <div className="flex gap-1">
            <button className={`btn !h-5 ${track.mute ? '!border-warn !bg-warn !text-bg' : ''}`} onClick={() => run({ type: 'SetTrack', trackId: id, patch: { mute: !track.mute } })}>M</button>
            <button className={`btn !h-5 ${track.solo ? 'btn-on' : ''}`} onClick={() => run({ type: 'SetTrack', trackId: id, patch: { solo: !track.solo } })}>S</button>
          </div>
        </>
      ) : <div className="h-[51px] text-center text-[10px] text-dim">Stereo out</div>}
      <button className="btn !h-4 w-full !text-[10px]" title="Effects on this channel" onClick={() => set((s) => ({ tab: 'effects', trackId: track ? id : s.trackId }))}>
        FX {(track ? track.effects : p.masterEffects).length}
      </button>
      <div className="flex min-h-16 flex-1 items-stretch justify-center gap-1">
        <div className="relative w-[22px]"><input type="range" className="fader absolute inset-0" min={-60} max={6} step={0.1} value={Math.max(-60, volume)} aria-label="Volume" title="Double-click: 0 dB" onChange={(e) => setVolume(Number(e.target.value) <= -60 ? -90 : Number(e.target.value))} onDoubleClick={() => setVolume(0)} /></div>
        <div className="relative w-3"><div className="absolute inset-0 [&>canvas]:h-full [&>canvas]:w-full"><Meter id={id} width={12} height={120} /></div></div>
      </div>
      <div className="num text-[10px]">{formatDb(volume)} dB</div>
    </div>
  );
}

function Editor() {
  const p = useProject();
  const selection = useStore((s) => s.selection);
  const version = useStore((s) => s.assetsVersion);
  const ref = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const one = selection.length === 1 ? clipById(p, selection[0]) : null;
  const found = one?.clip.assetId ? one : null;
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = ref.current!;
    c.width = size.w;
    c.height = size.h;
    const g = c.getContext('2d')!;
    if (!found || !size.w) return;
    const { clip, track } = found;
    g.fillStyle = track.color;
    drawWave(g, clip.assetId!, clip.offset, 10 ** (clip.gainDb / 20), 0, size.w, 4, size.h - 8, clip.duration / size.w, 0, size.w);
    g.strokeStyle = '#e8eaf0';
    g.beginPath();
    const x = (s: number) => (s / clip.duration) * size.w;
    if (clip.fadeIn > 0) { g.moveTo(0, size.h); g.lineTo(x(clip.fadeIn), 0); }
    if (clip.fadeOut > 0) { g.moveTo(size.w - x(clip.fadeOut), 0); g.lineTo(size.w, size.h); }
    g.stroke();
  }, [found, size, version]);
  return (
    <div ref={box} className="relative min-h-0 flex-1">
      <canvas ref={ref} className="absolute inset-0" />
      {!found && <div className="absolute inset-0 grid place-items-center text-dim">Select one audio clip to see its waveform. Edit gain and fades in the inspector.</div>}
    </div>
  );
}

export function BottomPanel() {
  const p = useProject();
  const tab = useStore((s) => s.tab);
  const height = useStore((s) => s.panels.bottomHeight);
  const resize = (e: React.PointerEvent) => {
    const y = e.clientY, start = height;
    const mv = (ev: PointerEvent) => set((s) => ({ panels: { ...s.panels, bottomHeight: Math.max(170, Math.min(innerHeight - 250, start + y - ev.clientY)) } }));
    const end = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', end); };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', end);
  };
  return (
    <div className="flex shrink-0 flex-col border-t border-line bg-bg2" style={{ height }}>
      <div className="h-1 cursor-ns-resize hover:bg-accent" onPointerDown={resize} />
      <div className="flex gap-3 border-b border-line px-2">
        {([['mixer', 'Mixer'], ['drums', 'Drum Sequencer'], ['piano', 'Piano Roll'], ['instrument', 'Instrument'], ['effects', 'Effects'], ['editor', 'Audio Editor']] as const).map(([id, label]) => (
          <button key={id} data-testid={`tab-${id}`} className={`py-1 ${tab === id ? 'border-b-2 border-accent' : 'text-dim'}`} onClick={() => set({ tab: id })}>{label}</button>
        ))}
      </div>
      {tab === 'mixer' && (
        <div className="flex min-h-0 flex-1 overflow-x-auto">
          {p.tracks.map((t) => <Strip key={t.id} id={t.id} />)}
          <Strip id="master" />
        </div>
      )}
      {tab === 'drums' && <DrumSequencer />}
      {tab === 'piano' && <PianoRoll />}
      {tab === 'instrument' && <InstrumentPanel />}
      {tab === 'effects' && <EffectsPanel />}
      {tab === 'editor' && <Editor />}
    </div>
  );
}
