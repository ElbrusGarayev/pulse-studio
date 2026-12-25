import { useEffect, useRef, useState } from 'react';
import { Play, Star, Trash2 } from 'lucide-react';
import { DRUM_VOICES } from '../../../../packages/project-model/src/index.ts';
import { VOICE_NAMES } from '../../../../packages/instruments/src/index.ts';
import { CATEGORIES, type Sample } from '../../../desktop/src/library.ts';
import { decodeAt, factorySound, previewLibrary, type LibraryRef } from '../controller.ts';
import { ask, set, toast, useStore } from '../store.ts';
import { Commit } from './widgets.tsx';

export const LIBRARY_DRAG = 'application/x-pulse-library';
const drag = (ref: LibraryRef, name: string) => (e: React.DragEvent) => { e.dataTransfer.setData(LIBRARY_DRAG, JSON.stringify({ ref, name })); e.dataTransfer.effectAllowed = 'copy'; };

function Wave({ data }: { data: Float32Array }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!, g = c.getContext('2d')!, per = data.length / c.width;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#a5ec83';
    for (let x = 0; x < c.width; x++) {
      let peak = 0;
      for (let i = Math.floor(x * per); i < (x + 1) * per && i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
      g.fillRect(x, c.height / 2 - (peak * c.height) / 2, 1, Math.max(1, peak * c.height));
    }
  }, [data]);
  return <canvas ref={ref} width={184} height={34} className="mt-1 w-full rounded border border-line bg-bg" />;
}

export function Library() {
  const [items, setItems] = useState<Sample[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState<string | null>(null);
  const [wave, setWave] = useState<Float32Array | null>(null);
  const version = useStore((s) => s.assetsVersion);
  const reload = () => window.pulse.libraryList().then(setItems, (e) => toast((e as Error).message, 'error'));
  useEffect(() => { void reload(); }, [version]);

  const add = async (folder: boolean) => {
    try {
      const r = await window.pulse.libraryImport(folder);
      if (r.added || r.duplicates) toast(`Added ${r.added} sample${r.added === 1 ? '' : 's'}${r.duplicates ? `, skipped ${r.duplicates} duplicate${r.duplicates === 1 ? '' : 's'}` : ''}.`);
      for (const e of r.errors.slice(0, 3)) toast(e, 'warn');
      await reload();
    } catch (e) { toast((e as Error).message, 'error'); set({ busy: null }); }
  };
  const update = async (id: string, patch: Parameters<typeof window.pulse.libraryUpdate>[1]) => { await window.pulse.libraryUpdate(id, patch); await reload(); };
  const select = async (ref: LibraryRef, key: string) => {
    void previewLibrary(ref);
    if (open === key) return setOpen(null);
    setOpen(key);
    setWave(null);
    try {
      if ('factory' in ref) return setWave(factorySound(ref.factory));
      const buffer = await decodeAt(await window.pulse.libraryRead(ref.sample));
      setWave(buffer.getChannelData(0));
      if (!items.find((s) => s.id === ref.sample)?.duration) await update(ref.sample, { duration: buffer.duration });
    } catch { toast('That sample could not be decoded.', 'error'); }
  };
  const remove = async (s: Sample) => {
    const a = await ask('Remove from library?', `"${s.name}" is removed from the sample library. Projects that already use it keep their own copy.`, [{ label: 'Cancel', value: 'no' }, { label: 'Remove', value: 'yes', primary: true }]);
    if (a.value === 'yes') { await window.pulse.libraryRemove(s.id); await reload(); }
  };

  const q = query.toLowerCase();
  const shown = items
    .filter((s) => filter === 'all' || (filter === 'fav' ? s.favorite : filter === 'recent' ? s.usedAt > 0 : s.category === filter))
    .filter((s) => !q || `${s.name} ${s.tags.join(' ')} ${s.key}`.toLowerCase().includes(q))
    .sort((a, b) => (filter === 'recent' ? b.usedAt - a.usedAt : a.name.localeCompare(b.name)))
    .slice(0, 300);

  return (
    <div data-testid="library">
      <div className="mb-2 flex gap-1">
        <button className="btn flex-1" data-testid="library-add" onClick={() => void add(false)}>Add files…</button>
        <button className="btn flex-1" onClick={() => void add(true)}>Add folder…</button>
      </div>
      <input className="field mb-1 w-full" placeholder="Search name, tag, key" value={query} onChange={(e) => setQuery(e.target.value)} />
      <select className="field mb-2 w-full" aria-label="Library filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="all">All my samples</option><option value="fav">Favorites</option><option value="recent">Recently used</option>
        {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
      </select>
      {shown.map((s) => (
        <div key={s.id} className="rounded px-1 py-0.5 hover:bg-panel" data-testid="sample">
          <div draggable onDragStart={drag({ sample: s.id }, s.name)} className="flex cursor-grab items-center gap-1">
            <button className="btn !h-5" title="Preview and details" onClick={() => void select({ sample: s.id }, s.id)}><Play size={10} /></button>
            <span className="min-w-0 flex-1 truncate" title={s.name}>{s.name}</span>
            <button title="Favorite" aria-pressed={s.favorite} className={s.favorite ? 'text-warn' : 'text-dim'} onClick={() => void update(s.id, { favorite: !s.favorite })}><Star size={11} fill={s.favorite ? 'currentColor' : 'none'} /></button>
          </div>
          {open === s.id && (
            <div className="flex flex-col gap-1 pb-1">
              {wave && <Wave data={wave} />}
              <div className="num text-[10px] text-dim">{s.duration ? `${s.duration.toFixed(2)} s` : '…'}</div>
              <select className="field" aria-label="Category" value={s.category} onChange={(e) => void update(s.id, { category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
              <div className="flex gap-1">
                <Commit className="num w-14" placeholder="BPM" aria-label="Sample BPM" value={s.bpm ?? ''} onCommit={(v) => void update(s.id, { bpm: Number(v) || null })} />
                <Commit className="min-w-0 flex-1" placeholder="Key" aria-label="Sample key" value={s.key} onCommit={(v) => void update(s.id, { key: v })} />
                <button className="btn" title="Remove from library" onClick={() => void remove(s)}><Trash2 size={11} /></button>
              </div>
              <Commit placeholder="Tags, comma separated" aria-label="Tags" value={s.tags.join(', ')} onCommit={(v) => void update(s.id, { tags: v.split(',') })} />
            </div>
          )}
        </div>
      ))}
      {!items.length && <p className="mb-2 text-dim">Your samples are shared by all projects. Add files or a whole folder.</p>}
      <div className="label mt-3 mb-1">Factory sounds</div>
      {DRUM_VOICES.filter((v) => VOICE_NAMES[v].toLowerCase().includes(q)).map((v) => (
        <div key={v} className="rounded px-1 py-0.5 hover:bg-panel">
          <div draggable onDragStart={drag({ factory: v }, VOICE_NAMES[v])} className="flex cursor-grab items-center gap-1">
            <button className="btn !h-5" title="Preview" onClick={() => void select({ factory: v }, `f-${v}`)}><Play size={10} /></button>
            <span>{VOICE_NAMES[v]}</span>
          </div>
          {open === `f-${v}` && wave && <Wave data={wave} />}
        </div>
      ))}
    </div>
  );
}
