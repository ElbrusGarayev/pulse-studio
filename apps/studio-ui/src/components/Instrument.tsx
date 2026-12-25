import { useEffect, useState } from 'react';
import type { DrumChannel, SynthParams, Track } from '../../../../packages/project-model/src/index.ts';
import { SYNTH_PRESETS, VOICE_NAMES } from '../../../../packages/instruments/src/index.ts';
import { assetFor, auditionDrum, auditionNote } from '../controller.ts';
import { ask, run, set, toast, useProject, useStore } from '../store.ts';
import { Slider } from './widgets.tsx';

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="flex w-56 shrink-0 flex-col gap-0.5"><div className="label !text-accent">{title}</div>{children}</div>
);

function DrumSound({ track }: { track: Track }) {
  const p = useProject();
  const channelId = useStore((s) => s.channelId);
  const c = track.channels!.find((x) => x.id === channelId) ?? track.channels![0];
  const [library, setLibrary] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { void window.pulse.libraryList().then(setLibrary); }, []);
  const patch = (v: Partial<DrumChannel>, key?: string) => run({ type: 'SetDrumChannel', trackId: track.id, channelId: c.id, patch: v }, key ? `${c.id}-${key}` : null);
  const slider = (label: string, key: keyof DrumChannel, min: number, max: number, step: number, unit = '', log = false) =>
    <Slider label={label} min={min} max={max} step={step} unit={unit} log={log} value={c[key] as number} onChange={(v) => patch({ [key]: v }, key)} />;
  const kick = c.voice === 'kick';
  const pick = async (value: string) => {
    if (!value) return patch({ sampleAssetId: null });
    try {
      const [kind, id] = value.split(':');
      const assetId = kind === 'asset' ? id : await assetFor({ sample: id }, library.find((x) => x.id === id)!.name);
      patch({ sampleAssetId: assetId });
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-wrap content-start gap-4 overflow-auto p-2" data-testid="drum-sound">
      <Group title={kick ? 'Techno kick designer' : 'Sound'}>
        <select className="field" aria-label="Drum channel" value={c.id} onChange={(e) => set({ channelId: e.target.value })}>{track.channels!.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select className="field" aria-label="Sample" value={c.sampleAssetId ? `asset:${c.sampleAssetId}` : ''} onChange={(e) => void pick(e.target.value)}>
          <option value="">Synthesized {VOICE_NAMES[c.voice].toLowerCase()}</option>
          <optgroup label="Project audio">{p.assets.map((a) => <option key={a.id} value={`asset:${a.id}`}>{a.name}</option>)}</optgroup>
          <optgroup label="Sample library">{library.map((x) => <option key={x.id} value={`lib:${x.id}`}>{x.name}</option>)}</optgroup>
        </select>
        <button className="btn" onClick={() => auditionDrum(track, c)}>Preview</button>
        {!c.sampleAssetId && (
          <>
            {slider(kick ? 'Tune' : c.voice === 'fx' ? 'Impact/Rise' : 'Tone', 'tone', 0, 1, 0.01)}
            {slider(kick ? 'Decay' : 'Length', 'body', 0, 1, 0.01)}
            {['kick', 'snare', 'tom', 'perc'].includes(c.voice) && slider(kick ? 'Pitch env' : 'Punch', 'punch', 0, 1, 0.01)}
            {kick && slider('Click', 'click', 0, 1, 0.01)}
            {kick && slider('Sub', 'sub', 0, 1, 0.01)}
          </>
        )}
        {slider(kick ? 'Saturation' : 'Distortion', 'drive', 0, 1, 0.01)}
      </Group>
      <Group title="Channel">
        {slider('Volume', 'volumeDb', -48, 6, 0.5, 'dB')}
        {slider('Pan', 'pan', -1, 1, 0.01)}
        {slider('Pitch', 'pitch', -24, 24, 1, 'st')}
        <label className="flex items-center gap-1 text-dim"><input type="checkbox" checked={c.reverse} onChange={(e) => patch({ reverse: e.target.checked })} />Reverse</label>
      </Group>
      <Group title={kick ? 'Envelope (transient)' : 'Envelope'}>
        {slider('Attack', 'attack', 0, 0.5, 0.001, 's')}
        {slider('Decay', 'decay', 0.01, 2, 0.01, 's')}
        {slider('Sustain', 'sustain', 0, 1, 0.01)}
        {slider('Release', 'release', 0, 1, 0.005, 's')}
      </Group>
      <Group title="Filter">
        <select className="field" aria-label="Channel filter" value={c.filter} onChange={(e) => patch({ filter: e.target.value as DrumChannel['filter'] })}><option value="off">Off</option><option value="lp">Low-pass</option><option value="hp">High-pass</option></select>
        {c.filter !== 'off' && slider('Cutoff', 'cutoff', 30, 18000, 10, 'Hz', true)}
      </Group>
    </div>
  );
}

const WAVES = ['sine', 'saw', 'square', 'triangle'] as const;

function Synth({ track }: { track: Track }) {
  const s = track.synth!;
  const [user, setUser] = useState<SynthParams[]>([]);
  const reload = () => void window.pulse.presetList().then(setUser);
  useEffect(reload, []);
  const patch = (v: Partial<SynthParams>, key?: string) => run({ type: 'SetSynth', trackId: track.id, patch: v }, key ? `${track.id}-${key}` : null);
  const slider = (label: string, key: keyof SynthParams, min: number, max: number, step: number, unit = '', log = false) =>
    <Slider label={label} min={min} max={max} step={step} unit={unit} log={log} value={s[key] as number} onChange={(v) => patch({ [key]: v }, key)} />;
  const wave = (label: string, key: 'wave1' | 'wave2') => (
    <label className="flex items-center gap-1.5"><span className="w-16 text-[10px] text-dim">{label}</span>
      <select className="field flex-1" aria-label={label} value={s[key]} onChange={(e) => patch({ [key]: e.target.value as SynthParams['wave1'] })}>{WAVES.map((w) => <option key={w}>{w}</option>)}</select>
    </label>
  );
  const load = (name: string) => {
    const found = [...SYNTH_PRESETS, ...user].find((x) => x.preset === name);
    if (found) patch({ ...found });
  };
  const save = async () => {
    const a = await ask('Save preset', 'Available in every project.', [{ label: 'Cancel', value: 'no' }, { label: 'Save', value: 'ok', primary: true }], `My ${s.preset}`);
    const name = a.text.trim().slice(0, 40);
    if (a.value !== 'ok' || !name) return;
    if (SYNTH_PRESETS.some((x) => x.preset === name)) return toast('That name belongs to a factory preset.', 'warn');
    try { await window.pulse.presetSave({ ...s, preset: name }); patch({ preset: name }); reload(); toast('Preset saved.'); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-wrap content-start gap-4 overflow-auto p-2" data-testid="synth-panel">
      <Group title={`${{ analog: 'Analog', acid: 'Acid', bass: 'Bass', atmos: 'Atmospheric' }[s.engine]} synth`}>
        <select className="field" data-testid="synth-preset" aria-label="Preset" value={s.preset} onChange={(e) => load(e.target.value)}>
          {(['analog', 'acid', 'bass', 'atmos'] as const).map((e) => <optgroup key={e} label={{ analog: 'Analog', acid: 'Acid', bass: 'Bass', atmos: 'Atmosphere' }[e]}>{SYNTH_PRESETS.filter((x) => x.engine === e).map((x) => <option key={x.preset}>{x.preset}</option>)}</optgroup>)}
          {user.length > 0 && <optgroup label="Mine">{user.map((x) => <option key={x.preset}>{x.preset}</option>)}</optgroup>}
        </select>
        <div className="flex gap-1">
          <button className="btn flex-1" onClick={() => auditionNote(track, s.engine === 'bass' ? 36 : s.engine === 'acid' ? 45 : 57, 0.6)}>Preview</button>
          <button className="btn flex-1" onClick={() => void save()}>Save preset</button>
          {user.some((x) => x.preset === s.preset) && <button className="btn" onClick={() => void window.pulse.presetDelete(s.preset).then(reload)}>Delete</button>}
        </div>
        {slider('Level', 'level', 0, 1, 0.01)}
        <label className="flex items-center gap-1 text-dim"><input type="checkbox" checked={s.mono} onChange={(e) => patch({ mono: e.target.checked })} />Mono (one note at a time)</label>
        {slider('Glide', 'glide', 0, 0.5, 0.005, 's')}
      </Group>
      <Group title="Oscillators">
        {wave('Osc 1', 'wave1')}
        {wave('Osc 2', 'wave2')}
        {slider('Osc 2 mix', 'mix', 0, 1, 0.01)}
        {slider('Osc 2 pitch', 'semi2', -24, 24, 1, 'st')}
        {slider('Noise', 'noise', 0, 1, 0.01)}
        {slider('Sub (mono)', 'sub', 0, 1, 0.01)}
        {slider('Unison', 'unison', 1, 7, 1)}
        {slider('Detune', 'detune', 0, 60, 1, 'ct')}
        {slider('Stereo width', 'width', 0, 1, 0.01)}
      </Group>
      <Group title="Filter">
        {s.engine !== 'acid' && (
          <select className="field" aria-label="Filter type" value={s.filter} onChange={(e) => patch({ filter: e.target.value as SynthParams['filter'] })}><option value="lp">Low-pass</option><option value="hp">High-pass</option><option value="bp">Band-pass</option></select>
        )}
        {slider('Cutoff', 'cutoff', 20, 18000, 1, 'Hz', true)}
        {slider('Resonance', 'resonance', 0, 1, 0.01)}
        {slider('Env amount', 'envAmount', -2, 5, 0.05, 'oct')}
        {slider('Env decay', 'envDecay', 0.01, 4, 0.01, 's', true)}
        {slider('LFO rate', 'lfoRate', 0.02, 12, 0.01, 'Hz', true)}
        {slider('LFO depth', 'lfoDepth', 0, 3, 0.05, 'oct')}
        {slider('Accent', 'accent', 0, 1, 0.01)}
      </Group>
      <Group title="Amp">
        {slider('Attack', 'attack', 0.001, 4, 0.001, 's', true)}
        {slider('Decay', 'decay', 0.01, 4, 0.01, 's', true)}
        {slider('Sustain', 'sustain', 0, 1, 0.01)}
        {slider('Release', 'release', 0.005, 6, 0.005, 's', true)}
        {slider('Distortion', 'drive', 0, 1, 0.01)}
        <p className="text-[10px] text-dim">Changes apply from the next note.</p>
      </Group>
    </div>
  );
}

export function InstrumentPanel() {
  const p = useProject();
  const trackId = useStore((s) => s.trackId);
  const track = p.tracks.find((t) => t.id === trackId);
  if (!track || track.kind === 'audio') return <div className="grid flex-1 place-items-center text-dim">Select a drum or synth track to edit its instrument.</div>;
  return track.kind === 'drum' ? <DrumSound key={track.id} track={track} /> : <Synth key={track.id} track={track} />;
}
