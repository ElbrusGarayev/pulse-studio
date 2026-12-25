import { useState } from 'react';
import { barSeconds, DRUM_VOICES, newId, type DrumChannel, type DrumPattern, type Step, type Track } from '../../../../packages/project-model/src/index.ts';
import { drumChannel, VOICE_NAMES } from '../../../../packages/instruments/src/index.ts';
import { generateGroove, humanizeSteps, rhythmPattern, RHYTHM_PRESETS, step as makeStep } from '../../../../packages/sequencer/src/index.ts';
import type { Command } from '../../../../packages/command-engine/src/index.ts';
import { activePattern, auditionDrum, newPatternClip, addDrumTrack, savePattern } from '../controller.ts';
import { project, run, set, useProject, useStore } from '../store.ts';
import { Commit, Slider } from './widgets.tsx';

/** Pattern picker shared by the drum sequencer and the piano roll. */
export function PatternBar({ track, type, patternId, clipId }: { track: Track; type: 'drum' | 'notes'; patternId: string; clipId: string | null }) {
  const p = useProject();
  const pattern = p.patterns.find((x) => x.id === patternId)!;
  return (
    <>
      <span className="label">{track.name}</span>
      <select className="field max-w-40" data-testid="pattern-select" value={patternId} title="Pattern (a selected clip switches to it)"
        onChange={(e) => { set({ patternId: e.target.value }); if (clipId) run({ type: 'SetClipPattern', clipId, patternId: e.target.value }); }}>
        {p.patterns.filter((x) => x.type === type).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <Commit className="w-28" aria-label="Pattern name" value={pattern.name} onCommit={(v) => v.trim() && run({ type: 'RenamePattern', patternId, name: v.trim().slice(0, 60) })} />
      <button className="btn" title="New empty pattern, placed on the timeline" onClick={() => newPatternClip(track.id)}>New</button>
      <button className="btn" data-testid="save-pattern" title="Keep this pattern to use in any track or project (see Patterns)" onClick={() => void savePattern(patternId, track.id)}>Save to library</button>
      {clipId && <button className="btn" title="Give this clip its own copy of the pattern" onClick={() => { run({ type: 'MakePatternUnique', clipId }); set({ patternId: project().patterns.at(-1)!.id }); }}>Make unique</button>}
    </>
  );
}

function StepPopover({ x, y, value, change, close }: { x: number; y: number; value: Step; change: (s: Step | null) => void; close: () => void }) {
  return (
    <div className="fixed inset-0 z-40" onPointerDown={close}>
      <div className="absolute w-64 rounded border border-line bg-panel p-2 shadow-xl" data-testid="step-popover" style={{ left: Math.min(x, innerWidth - 270), top: Math.min(y, innerHeight - 190) }} onPointerDown={(e) => e.stopPropagation()}>
        <Slider label="Velocity" min={0.05} max={1} step={0.01} value={value.v} onChange={(v) => change({ ...value, v })} />
        <Slider label="Probability" min={0} max={1} step={0.05} value={value.p} onChange={(v) => change({ ...value, p: v })} />
        <Slider label="Microtime" min={-0.5} max={0.5} step={0.01} value={value.m} onChange={(m) => change({ ...value, m })} />
        <Slider label="Ratchet" min={1} max={4} step={1} value={value.r} onChange={(r) => change({ ...value, r })} />
        <div className="mt-1 flex gap-1">
          <button className={`btn flex-1 ${value.flam ? 'btn-on' : ''}`} onClick={() => change({ ...value, flam: !value.flam })}>Flam</button>
          <button className={`btn flex-1 ${value.v >= 1 ? 'btn-on' : ''}`} onClick={() => change({ ...value, v: value.v >= 1 ? 0.75 : 1 })}>Accent</button>
          <button className="btn flex-1" onClick={() => { change(null); close(); }}>Remove</button>
        </div>
      </div>
    </div>
  );
}

export function DrumSequencer() {
  const p = useProject();
  const selection = useStore((s) => s.selection);
  const trackId = useStore((s) => s.trackId);
  const patternId = useStore((s) => s.patternId);
  const channelId = useStore((s) => s.channelId);
  const [popover, setPopover] = useState<{ x: number; y: number; channel: string; index: number } | null>(null);
  const [groove, setGroove] = useState({ energy: 0.6, complexity: 0.4, seed: 1 });
  void selection; void trackId; void patternId;
  const active = activePattern('drum');
  if (!active?.pattern) {
    return (
      <div className="grid flex-1 place-items-center gap-2 text-dim">
        <button className="btn !px-3" onClick={() => (active ? newPatternClip(active.track.id) : addDrumTrack())}>{active ? 'New drum pattern' : 'Add a drum machine track'}</button>
      </div>
    );
  }
  const { track, clip } = active;
  const pattern = active.pattern as DrumPattern;
  const laneOf = (c: DrumChannel) => pattern.lanes[c.id];
  const stepAt = (c: DrumChannel, i: number) => laneOf(c)?.steps[i] ?? null;
  const write = (channel: string, index: number, value: Step | null, key: string | null = null) => run({ type: 'SetStep', patternId: pattern.id, channelId: channel, index, step: value }, key);
  const patch = (c: DrumChannel, value: Partial<DrumChannel>) => run({ type: 'SetDrumChannel', trackId: track.id, channelId: c.id, patch: value });
  const replaceLanes = (lanes: DrumPattern['lanes']) => run(track.channels!.map((c): Command => ({ type: 'SetLane', patternId: pattern.id, channelId: c.id, steps: lanes[c.id]?.steps ?? [], length: lanes[c.id]?.length ?? pattern.length })));
  const preset = (name: string) => {
    const x = RHYTHM_PRESETS.find((r) => r.name === name)!;
    const made = rhythmPattern(track.channels!, name, x.lanes, x.swing);
    run([{ type: 'SetPatternLength', patternId: pattern.id, length: Math.max(16, pattern.length) }, { type: 'SetSwing', patternId: pattern.id, swing: x.swing }]);
    replaceLanes(made.lanes);
  };
  // Very long patterns (rolls, risers) are edited a page at a time.
  const count = Math.min(pattern.length, 256);
  const bar = barSeconds(p);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="drum-sequencer">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-2 py-1 whitespace-nowrap [&>*]:shrink-0">
        <PatternBar track={track} type="drum" patternId={pattern.id} clipId={clip?.id ?? null} />
        <span className="label ml-2">Steps</span>
        <select className="field" data-testid="pattern-length" value={[16, 32, 64].includes(pattern.length) ? pattern.length : 'custom'} onChange={(e) => e.target.value !== 'custom' && run({ type: 'SetPatternLength', patternId: pattern.id, length: Number(e.target.value) })}>
          <option value={16}>16</option><option value={32}>32</option><option value={64}>64</option><option value="custom">Custom</option>
        </select>
        <Commit className="num w-12" aria-label="Custom length" value={pattern.length} onCommit={(v) => Number(v) >= 1 && run({ type: 'SetPatternLength', patternId: pattern.id, length: Number(v) })} />
        <div className="w-44"><Slider label="Swing" min={0} max={0.75} step={0.01} value={pattern.swing} onChange={(v) => run({ type: 'SetSwing', patternId: pattern.id, swing: v }, `swing-${pattern.id}`)} /></div>
        <select className="field" data-testid="rhythm-preset" value="" onChange={(e) => e.target.value && preset(e.target.value)}>
          <option value="">Rhythm preset…</option>
          {RHYTHM_PRESETS.map((r) => <option key={r.name}>{r.name}</option>)}
        </select>
        <button className="btn" title="Generate a new groove from energy, complexity and seed" onClick={() => { replaceLanes(generateGroove(track.channels!, groove)); setGroove({ ...groove, seed: groove.seed + 1 }); }}>Generate</button>
        <label className="text-[10px] text-dim">Energy<input type="range" className="w-14" min={0} max={1} step={0.05} value={groove.energy} onChange={(e) => setGroove({ ...groove, energy: Number(e.target.value) })} /></label>
        <label className="text-[10px] text-dim">Complexity<input type="range" className="w-14" min={0} max={1} step={0.05} value={groove.complexity} onChange={(e) => setGroove({ ...groove, complexity: Number(e.target.value) })} /></label>
        <label className="text-[10px] text-dim">Seed <Commit className="num w-12" value={groove.seed} onCommit={(v) => setGroove({ ...groove, seed: Math.floor(Number(v)) || 0 })} /></label>
        <button className="btn" title="Small random changes to velocity and timing" onClick={() => replaceLanes(Object.fromEntries(Object.entries(pattern.lanes).map(([id, l], i) => [id, { ...l, steps: humanizeSteps(l.steps, Date.now() % 1e6 + i) }])))}>Humanize</button>
        <button className="btn" onClick={() => replaceLanes({})}>Clear</button>
        {!clip && <button className="btn" onClick={() => run({ type: 'AddPatternClip', trackId: track.id, patternId: pattern.id, start: Math.ceil(Math.max(0, ...track.clips.map((c) => c.start + c.duration)) / bar - 1e-6) * bar })}>Add to timeline</button>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {track.channels!.map((c) => {
          const length = laneOf(c)?.length ?? pattern.length;
          return (
            <div key={c.id} className={`flex w-max items-center gap-1 px-1 py-px ${channelId === c.id ? 'bg-panel' : ''}`} data-testid={`lane-${c.voice}`}>
              <div className="sticky left-0 z-10 flex w-52 items-center gap-1 bg-bg2 pr-1">
                <button className="min-w-0 flex-1 truncate text-left hover:text-accent" title="Preview and edit sound" onClick={() => { set({ channelId: c.id }); auditionDrum(track, c); }}>{c.name}</button>
                <button className={`btn !h-5 ${c.mute ? '!border-warn !bg-warn !text-bg' : ''}`} aria-label={`Mute ${c.name}`} onClick={() => patch(c, { mute: !c.mute })}>M</button>
                <button className={`btn !h-5 ${c.solo ? 'btn-on' : ''}`} aria-label={`Solo ${c.name}`} onClick={() => patch(c, { solo: !c.solo })}>S</button>
                <button className="btn !h-5" title="Edit sound" onClick={() => set({ channelId: c.id, tab: 'instrument', trackId: track.id })}>⚙</button>
                <Commit className="num !h-5 w-9" aria-label={`${c.name} lane length`} title="Lane length in steps (different lengths make polyrhythms)" value={length}
                  onCommit={(v) => Number(v) >= 1 && run({ type: 'SetLane', patternId: pattern.id, channelId: c.id, steps: laneOf(c)?.steps ?? [], length: Number(v) })} />
              </div>
              {Array.from({ length: count }, (_, i) => {
                const s = stepAt(c, i);
                const out = i >= length;
                return (
                  <button key={i} aria-label={`${c.name} step ${i + 1}`} aria-pressed={!!s} disabled={out}
                    className={`relative h-5 w-5 shrink-0 overflow-hidden rounded-sm border ${i % 4 === 0 ? 'ml-0.5' : ''} ${out ? 'border-transparent bg-bg2 opacity-40' : Math.floor(i / 4) % 2 ? 'border-line bg-bg' : 'border-line bg-panel'}`}
                    onClick={(e) => {
                      if (e.altKey && s) return setPopover({ x: e.clientX, y: e.clientY, channel: c.id, index: i });
                      set({ channelId: c.id });
                      write(c.id, i, s ? null : makeStep(e.shiftKey ? 1 : 0.8));
                      if (!s) auditionDrum(track, c);
                    }}
                    onContextMenu={(e) => { e.preventDefault(); if (!s) write(c.id, i, makeStep()); setPopover({ x: e.clientX, y: e.clientY, channel: c.id, index: i }); }}>
                    {s && <span className="absolute inset-x-0 bottom-0" style={{ height: `${25 + s.v * 75}%`, background: s.v >= 1 ? '#e8eaf0' : track.color, opacity: 0.35 + s.p * 0.65 }} />}
                    {s && (s.r > 1 || s.flam || s.m !== 0) && <span className="absolute top-0 right-0 text-[8px] leading-none text-ink">{s.r > 1 ? s.r : s.flam ? 'f' : '·'}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
        <div className="sticky left-0 flex items-center gap-2 px-1 py-1">
          <select className="field" value="" aria-label="Add drum channel" onChange={(e) => e.target.value && run({ type: 'AddDrumChannel', trackId: track.id, channel: { ...drumChannel(e.target.value as DrumChannel['voice']), id: newId() } })}>
            <option value="">+ Channel…</option>
            {DRUM_VOICES.map((v) => <option key={v} value={v}>{VOICE_NAMES[v]}</option>)}
          </select>
          <span className="text-[10px] text-dim">Click: on/off · Shift-click: accent · Right-click: velocity, probability, microtiming, ratchet, flam</span>
        </div>
      </div>
      {popover && stepAt(track.channels!.find((c) => c.id === popover.channel)!, popover.index) && (
        <StepPopover x={popover.x} y={popover.y} value={stepAt(track.channels!.find((c) => c.id === popover.channel)!, popover.index)!}
          change={(v) => write(popover.channel, popover.index, v, `step-${popover.channel}-${popover.index}`)} close={() => setPopover(null)} />
      )}
    </div>
  );
}
