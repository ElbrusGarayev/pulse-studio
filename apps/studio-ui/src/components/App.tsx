import { useEffect, useState } from 'react';
import { barSeconds, projectEnd } from '../../../../packages/project-model/src/index.ts';
import { cancelExport, exportAudio, type ExportSettings } from '../controller.ts';
import { dismiss, set, useProject, useStore, type Dialog } from '../store.ts';
import { TransportBar } from './TransportBar.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Timeline } from './Timeline.tsx';
import { BottomPanel, Inspector } from './Panels.tsx';
import { ContextMenu } from './widgets.tsx';

const Modal = ({ children, label }: { children: React.ReactNode; label: string }) => (
  <div className="fixed inset-0 z-50 grid place-items-center bg-black/60">
    <div role="dialog" aria-label={label} className="w-[420px] rounded-md border border-line bg-panel p-4 shadow-2xl">{children}</div>
  </div>
);

function Prompt({ dialog }: { dialog: Dialog }) {
  const [text, setText] = useState(dialog.input ?? '');
  const primary = dialog.choices.find((c) => c.primary);
  return (
    <Modal label={dialog.title}>
      <div className="mb-1 text-sm font-semibold">{dialog.title}</div>
      {dialog.body && <p className="mb-3 text-dim">{dialog.body}</p>}
      <form onSubmit={(e) => { e.preventDefault(); dialog.resolve(primary?.value ?? null, text); }}>
        {dialog.input !== undefined && <input autoFocus className="field mb-3 w-full" value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />}
        <div className="flex justify-end gap-2">
          {dialog.choices.map((c) => (
            <button key={c.value} type={c.primary ? 'submit' : 'button'} autoFocus={c.primary && dialog.input === undefined} className={`btn !px-3 ${c.primary ? 'btn-on' : ''}`} onClick={c.primary ? undefined : () => dialog.resolve(c.value, text)}>{c.label}</button>
          ))}
        </div>
      </form>
    </Modal>
  );
}

function ExportDialog() {
  const p = useProject();
  const trackName = useStore((s) => p.tracks.find((t) => t.id === s.trackId)?.name);
  const [s, setS] = useState<ExportSettings>({ range: 'all', source: 'mix', sampleRate: 48000, bitDepth: 24, normalize: false, dither: true, masterEffects: true, tail: true });
  const [progress, setProgress] = useState<{ label: string; fraction: number } | null>(null);
  const patch = (v: Partial<ExportSettings>) => setS({ ...s, ...v });
  const seconds = s.range === 'loop' ? p.loop.end - p.loop.start : projectEnd(p);
  const close = () => set({ exportOpen: false });
  useEffect(() => () => cancelExport(), []);
  const start = async () => {
    setProgress({ label: 'Preparing', fraction: 0 });
    const ok = await exportAudio(s, (label, fraction) => setProgress({ label, fraction }));
    setProgress(null);
    if (ok) close();
  };
  const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="flex items-center justify-between"><span className="text-dim">{label}</span>{children}</label>;
  return (
    <Modal label="Export">
      <div className="mb-3 text-sm font-semibold">Export WAV</div>
      <fieldset disabled={!!progress} className="flex flex-col gap-2">
        <Field label="Range">
          <select className="field w-56" data-testid="export-range" value={s.range} onChange={(e) => patch({ range: e.target.value as 'all' | 'loop' })}>
            <option value="all">Whole arrangement</option>
            <option value="loop">Loop range ({((p.loop.end - p.loop.start) / barSeconds(p)).toFixed(1)} bars)</option>
          </select>
        </Field>
        <Field label="Source">
          <select className="field w-56" value={s.source} onChange={(e) => patch({ source: e.target.value as 'mix' | 'track' })}>
            <option value="mix">Master mix</option>
            <option value="track" disabled={!trackName}>Selected track only{trackName ? `: ${trackName}` : ''}</option>
          </select>
        </Field>
        <Field label="Sample rate">
          <select className="field w-56" data-testid="export-rate" value={s.sampleRate} onChange={(e) => patch({ sampleRate: Number(e.target.value) })}>
            <option value={44100}>44.1 kHz</option><option value={48000}>48 kHz</option><option value={96000}>96 kHz</option>
          </select>
        </Field>
        <Field label="Bit depth">
          <select className="field w-56" data-testid="export-depth" value={s.bitDepth} onChange={(e) => patch({ bitDepth: Number(e.target.value) as 16 | 24 | 32 })}>
            <option value={16}>16-bit</option><option value={24}>24-bit</option><option value={32}>32-bit float</option>
          </select>
        </Field>
        <Field label="Normalize peak to -0.3 dBFS"><input type="checkbox" checked={s.normalize} onChange={(e) => patch({ normalize: e.target.checked })} /></Field>
        <Field label="Include master effects"><input type="checkbox" checked={s.masterEffects} onChange={(e) => patch({ masterEffects: e.target.checked })} /></Field>
        <Field label="Include effect tails"><input type="checkbox" checked={s.tail} onChange={(e) => patch({ tail: e.target.checked })} /></Field>
        <Field label="Dither (16/24-bit)"><input type="checkbox" checked={s.dither && s.bitDepth !== 32} disabled={s.bitDepth === 32} onChange={(e) => patch({ dither: e.target.checked })} /></Field>
        <button type="button" className="btn" onClick={() => patch({ sampleRate: 48000, bitDepth: 24, normalize: false, dither: true, range: 'all', source: 'mix', masterEffects: true, tail: true })}>YouTube preset: 48 kHz, 24-bit WAV</button>
      </fieldset>
      <div className="num mt-2 text-dim">{seconds.toFixed(1)} s · about {((seconds * s.sampleRate * 2 * s.bitDepth) / 8 / 1e6).toFixed(1)} MB</div>
      {progress && (
        <div className="mt-2">
          <div className="mb-1 text-dim">{progress.label}…</div>
          <div className="h-1.5 rounded bg-bg"><div className="h-full rounded bg-accent" style={{ width: `${progress.fraction * 100}%` }} /></div>
        </div>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <button className="btn !px-3" onClick={progress ? cancelExport : close}>{progress ? 'Cancel export' : 'Close'}</button>
        <button className="btn btn-on !px-3" data-testid="export-start" disabled={!!progress || seconds <= 0} onClick={() => void start()}>Choose file and export</button>
      </div>
    </Modal>
  );
}

export function App() {
  const ready = useStore((s) => s.ready);
  const panels = useStore((s) => s.panels);
  const busy = useStore((s) => s.busy);
  const toasts = useStore((s) => s.toasts);
  const dialog = useStore((s) => s.dialog);
  const menu = useStore((s) => s.menu);
  const exportOpen = useStore((s) => s.exportOpen);
  return (
    <div className="flex h-full flex-col" data-testid={ready ? 'app-ready' : 'app-loading'}
      // Files dropped outside the timeline must not navigate the window.
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => e.preventDefault()}>
      <TransportBar />
      <div className="flex min-h-0 flex-1">
        {panels.left && <Sidebar />}
        <main className="flex min-w-0 flex-1 flex-col">
          <Timeline />
          {panels.bottom && <BottomPanel />}
        </main>
        {panels.right && <Inspector />}
      </div>
      {busy && <div role="status" className="fixed bottom-3 left-1/2 z-30 -translate-x-1/2 rounded border border-accent bg-panel px-3 py-1.5">{busy}…</div>}
      <div className="fixed right-3 bottom-3 z-50 flex w-96 flex-col gap-1.5">
        {toasts.map((t) => (
          <button key={t.id} data-testid="toast" className={`rounded border bg-panel px-3 py-2 text-left break-words shadow-lg ${t.kind === 'error' ? 'border-err' : t.kind === 'warn' ? 'border-warn' : 'border-line'}`} onClick={() => dismiss(t.id)}>{t.text}</button>
        ))}
      </div>
      {menu && <ContextMenu {...menu} close={() => set({ menu: null })} />}
      {exportOpen && <ExportDialog />}
      {dialog && <Prompt key={dialog.title} dialog={dialog} />}
    </div>
  );
}
