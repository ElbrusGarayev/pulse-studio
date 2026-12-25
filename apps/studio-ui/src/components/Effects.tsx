import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Power, X } from 'lucide-react';
import type { Effect, EffectType } from '../../../../packages/project-model/src/index.ts';
import { createEffect, EFFECT_PRESETS, EFFECTS } from '../../../../packages/sequencer/src/index.ts';
import { run, useProject, useStore } from '../store.ts';
import { Slider } from './widgets.tsx';

/** Magnitude response of the EQ, computed by the same Web Audio filters that process the sound. */
function EqCurve({ effect }: { effect: Effect }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!, g = c.getContext('2d')!;
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const q = effect.params;
    const make = (type: BiquadFilterType, frequency: number, gain = 0, Q = 1) => new BiquadFilterNode(ctx, { type, frequency, gain, Q });
    const filters = [
      ...(q.lowCut > 20 ? [make('highpass', q.lowCut, 0, -3.01)] : []), make('lowshelf', 110, q.lowGain), make('peaking', q.midFreq, q.midGain, q.midQ),
      make('highshelf', 6000, q.highGain), ...(q.highCut < 20000 ? [make('lowpass', q.highCut, 0, -3.01)] : []),
    ];
    const freqs = Float32Array.from({ length: c.width }, (_, i) => 20 * 1000 ** (i / (c.width - 1)));
    const total = new Float32Array(c.width).fill(1), mag = new Float32Array(c.width), phase = new Float32Array(c.width);
    for (const f of filters) { f.getFrequencyResponse(freqs, mag, phase); for (let i = 0; i < c.width; i++) total[i] *= mag[i]; }
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#303640';
    g.fillRect(0, c.height / 2, c.width, 1);
    for (const hz of [100, 1000, 10000]) g.fillRect((Math.log(hz / 20) / Math.log(1000)) * c.width, 0, 1, c.height);
    g.strokeStyle = '#a5ec83';
    g.beginPath();
    total.forEach((m, i) => { const y = c.height / 2 - (Math.max(-24, Math.min(24, 20 * Math.log10(m || 1e-6))) / 24) * (c.height / 2 - 2); i ? g.lineTo(i, y) : g.moveTo(i, y); });
    g.stroke();
  }, [effect]);
  return <canvas ref={ref} width={224} height={52} className="rounded border border-line bg-bg" aria-label="EQ frequency response" />;
}

export function EffectsPanel() {
  const p = useProject();
  const trackId = useStore((s) => s.trackId);
  const [master, setMaster] = useState(false);
  const track = p.tracks.find((t) => t.id === trackId);
  const target = master || !track ? 'master' : track.id;
  const list = target === 'master' ? p.masterEffects : track!.effects;
  const [dragged, setDragged] = useState<string | null>(null);
  const add = (effect: Effect) => run({ type: 'AddEffect', target, effect });
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="effects-panel">
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1">
        <button className={`btn ${target !== 'master' ? 'btn-on' : ''}`} disabled={!track} onClick={() => setMaster(false)}>{track?.name ?? 'No track'}</button>
        <button className={`btn ${target === 'master' ? 'btn-on' : ''}`} onClick={() => setMaster(true)}>Master</button>
        <select className="field ml-2" data-testid="add-effect" value="" onChange={(e) => e.target.value && add(createEffect(e.target.value as EffectType))}>
          <option value="">+ Effect…</option>
          {Object.entries(EFFECTS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
        </select>
        <select className="field" value="" aria-label="Effect preset" onChange={(e) => e.target.value && add(EFFECT_PRESETS.find((x) => x.name === e.target.value)!.make())}>
          <option value="">+ Techno preset…</option>
          {EFFECT_PRESETS.map((x) => <option key={x.name}>{x.name}</option>)}
        </select>
        <span className="text-[10px] text-dim">Signal flows left to right. Drag a title to reorder.</span>
      </div>
      <div className="flex min-h-0 flex-1 gap-2 overflow-auto p-2">
        {!list.length && <div className="m-auto text-dim">No effects on this channel.</div>}
        {list.map((e, i) => {
          const def = EFFECTS[e.type];
          const patch = (v: { bypass?: boolean; mix?: number; params?: Record<string, number> }, key?: string) => run({ type: 'SetEffect', target, effectId: e.id, ...v }, key ? `${e.id}-${key}` : null);
          return (
            <div key={e.id} data-testid="effect" className={`flex w-60 shrink-0 flex-col gap-0.5 self-start rounded border border-line bg-panel p-1.5 ${e.bypass ? 'opacity-50' : ''}`}
              onDragOver={(ev) => ev.preventDefault()} onDrop={() => dragged && run({ type: 'MoveEffect', target, effectId: dragged, toIndex: i })}>
              <div className="flex cursor-grab items-center gap-1" draggable onDragStart={() => setDragged(e.id)}>
                <button className={`btn !h-5 ${e.bypass ? '' : 'btn-on'}`} title="Bypass" aria-label={`Bypass ${def.name}`} onClick={() => patch({ bypass: !e.bypass })}><Power size={11} /></button>
                <span className="flex-1 font-medium">{def.name}</span>
                <button className="btn !h-5" disabled={i === 0} title="Move earlier" onClick={() => run({ type: 'MoveEffect', target, effectId: e.id, toIndex: i - 1 })}><ChevronLeft size={11} /></button>
                <button className="btn !h-5" disabled={i === list.length - 1} title="Move later" onClick={() => run({ type: 'MoveEffect', target, effectId: e.id, toIndex: i + 1 })}><ChevronRight size={11} /></button>
                <button className="btn !h-5" title="Remove" aria-label={`Remove ${def.name}`} onClick={() => run({ type: 'RemoveEffect', target, effectId: e.id })}><X size={11} /></button>
              </div>
              {e.type === 'eq' && <EqCurve effect={e} />}
              {def.params.map((s) => (s.options ? (
                <label key={s.key} className="flex items-center gap-1.5"><span className="w-16 text-[10px] text-dim">{s.label}</span>
                  <select className="field flex-1" aria-label={s.label} value={e.params[s.key]} onChange={(ev) => patch({ params: { [s.key]: Number(ev.target.value) } })}>{s.options.map((o, k) => <option key={o} value={k}>{o}</option>)}</select>
                </label>
              ) : <Slider key={s.key} label={s.label} min={s.min} max={s.max} step={s.step} unit={s.unit} log={s.unit === 'Hz'} value={e.params[s.key]} onChange={(v) => patch({ params: { [s.key]: v } }, s.key)} />))}
              <Slider label="Dry / wet" min={0} max={1} step={0.01} value={e.mix} onChange={(v) => patch({ mix: v }, 'mix')} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
