import { useEffect, useRef, useState } from 'react';
import { ChevronsLeft, ChevronsRight, Download, Pause, Play, Redo2, Repeat, Save, Square, Triangle, Undo2, PanelLeft, PanelRight, PanelBottom } from 'lucide-react';
import { formatBars, formatClock } from '../../../../packages/project-model/src/index.ts';
import { engine, jumpBars, onFrame, playhead, save, stop, tapTempo, toggleLoop, toggleMetronome, togglePlay } from '../controller.ts';
import { project, redoEdit, run, set, undoEdit, useProject, useStore } from '../store.ts';
import { Commit, Meter } from './widgets.tsx';

const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].flatMap((n) => [`${n} major`, `${n} minor`]);
const METERS = ['4/4', '3/4', '2/4', '5/4', '6/8', '7/8'];

function Clock() {
  const bars = useRef<HTMLSpanElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  useEffect(() => onFrame(() => {
    const t = playhead();
    bars.current!.textContent = formatBars(project(), t);
    time.current!.textContent = formatClock(t);
  }), []);
  return (
    <div className="num flex w-40 items-baseline justify-between rounded border border-line bg-bg px-2 py-0.5">
      <span ref={bars} data-testid="position-bars" className="text-base text-accent">1.1.1</span>
      <span ref={time} data-testid="position-time" className="text-dim">0:00.000</span>
    </div>
  );
}

function Status() {
  const [text, setText] = useState({ usage: '', audio: '' });
  useEffect(() => {
    const id = setInterval(async () => {
      const m = await window.pulse.metrics();
      const ctx = engine?.ctx;
      setText({
        usage: `CPU ${m.cpuPercent.toFixed(0)}% · ${m.memoryMB.toFixed(0)} MB`,
        audio: ctx ? `${ctx.state} · ${ctx.sampleRate / 1000} kHz · ${Math.round((ctx.baseLatency + (ctx.outputLatency || 0)) * 1000)} ms` : 'no audio',
      });
    }, 2000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="num hidden min-w-0 flex-col items-end text-[10px] leading-tight text-dim xl:flex" title="App CPU and memory · audio engine state, rate, output latency">
      <span>{text.usage}</span><span className="truncate">{text.audio}</span>
    </div>
  );
}

export function TransportBar() {
  const p = useProject();
  const playing = useStore((s) => s.playing);
  const metronome = useStore((s) => s.metronome);
  const canUndo = useStore((s) => s.history.past.length > 0);
  const canRedo = useStore((s) => s.history.future.length > 0);
  const dirty = useStore((s) => s.history.present !== s.saved);
  const panel = (key: 'left' | 'right' | 'bottom') => () => set((s) => ({ panels: { ...s.panels, [key]: !s.panels[key] } }));
  const meter = `${p.timeSignature.num}/${p.timeSignature.den}`;
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-bg2 pr-2 pl-20" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
      <div className="contents [&>*]:[-webkit-app-region:no-drag]">
        <div className="flex gap-1">
          <button className="btn" title="Back one bar" onClick={() => jumpBars(-1)}><ChevronsLeft size={14} /></button>
          <button className={`btn ${playing ? 'btn-on' : ''}`} title="Play / Pause (Space)" data-testid="play" onClick={() => void togglePlay()}>{playing ? <Pause size={14} /> : <Play size={14} />}</button>
          <button className="btn" title="Stop (Home)" data-testid="stop" onClick={stop}><Square size={12} /></button>
          <button className="btn" title="Forward one bar" onClick={() => jumpBars(1)}><ChevronsRight size={14} /></button>
          <button className={`btn ${p.loop.enabled ? 'btn-on' : ''}`} title="Loop (⌘L)" data-testid="loop" onClick={toggleLoop}><Repeat size={14} /></button>
          <button className={`btn ${metronome ? 'btn-on' : ''}`} title="Metronome" onClick={toggleMetronome}><Triangle size={12} /></button>
        </div>
        <Clock />
        <label className="flex items-center gap-1"><span className="label">BPM</span>
          <Commit data-testid="bpm" className="num w-14" value={p.bpm} onCommit={(v) => Number(v) && run({ type: 'SetProjectTempo', bpm: Number(v) })} />
        </label>
        <button className="btn" title="Tap tempo" onClick={tapTempo}>Tap</button>
        <select className="field" title="Time signature" value={meter} onChange={(e) => { const [num, den] = e.target.value.split('/').map(Number); run({ type: 'SetProjectInfo', patch: { timeSignature: { num, den } } }); }}>
          {[...new Set([...METERS, meter])].map((m) => <option key={m}>{m}</option>)}
        </select>
        <select className="field" title="Musical key (project metadata)" value={p.key} onChange={(e) => run({ type: 'SetProjectInfo', patch: { key: e.target.value } })}>
          {KEYS.map((k) => <option key={k}>{k}</option>)}
        </select>
        <div className="flex gap-1">
          <button className="btn" title="Undo (⌘Z)" data-testid="undo" disabled={!canUndo} onClick={undoEdit}><Undo2 size={14} /></button>
          <button className="btn" title="Redo (⇧⌘Z)" data-testid="redo" disabled={!canRedo} onClick={redoEdit}><Redo2 size={14} /></button>
        </div>
        <div className="flex-1" />
        <Status />
        <Meter id="master" width={90} height={16} horizontal />
        <div className="flex gap-1">
          <button className="btn" title="Show/hide library" onClick={panel('left')}><PanelLeft size={14} /></button>
          <button className="btn" title="Show/hide editor" onClick={panel('bottom')}><PanelBottom size={14} /></button>
          <button className="btn" title="Show/hide inspector" onClick={panel('right')}><PanelRight size={14} /></button>
        </div>
        <button className="btn" title="Save (⌘S)" data-testid="save" onClick={() => void save()}><Save size={14} />Save{dirty && <span className="text-warn">●</span>}</button>
        <button className="btn btn-on" title="Export WAV (⇧⌘E)" data-testid="export" onClick={() => set({ exportOpen: true })}><Download size={14} />Export</button>
      </div>
    </header>
  );
}
