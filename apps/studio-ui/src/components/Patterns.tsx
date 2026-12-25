import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Play, Plus, Save, Trash2 } from 'lucide-react';
import { type Note, type Pattern } from '../../../../packages/project-model/src/index.ts';
import { CATEGORIES, factoryPatterns, savedCategory, type Category, type SavedPattern } from '../../../../packages/sequencer/src/index.ts';
import { insertSavedPattern, placeProjectPattern, previewPattern, savePattern } from '../controller.ts';
import { ask, toast, useProject, useStore } from '../store.ts';

export const PATTERN_DRAG = 'application/x-pulse-pattern';
export type PatternDrag = { project: string } | { saved: SavedPattern };
const drag = (ref: PatternDrag) => (e: React.DragEvent) => { e.dataTransfer.setData(PATTERN_DRAG, JSON.stringify(ref)); e.dataTransfer.effectAllowed = 'copy'; };

/** A small picture of the pattern: notes by pitch, or one row per drum lane. */
function Mini({ notes, lanes, length }: { notes?: Omit<Note, 'id'>[]; lanes?: (unknown | null)[][]; length: number }) {
  let marks: { x: number; y: number; w: number }[] = [];
  if (notes?.length) {
    const hi = Math.max(...notes.map((n) => n.pitch)), lo = Math.min(...notes.map((n) => n.pitch));
    marks = notes.map((n) => ({ x: (n.start / length) * 100, y: ((hi - n.pitch) / Math.max(1, hi - lo)) * 21, w: Math.max(1, (n.length / length) * 100) }));
  } else if (lanes?.length) {
    marks = lanes.flatMap((steps, row) => steps.flatMap((s, i) => (s && i < length ? [{ x: (i / length) * 100, y: lanes.length === 1 ? 10.5 : (row / (lanes.length - 1)) * 21, w: 70 / length }] : [])));
  }
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 w-full rounded border border-line bg-bg text-accent" aria-hidden>
      {marks.map((m, i) => <rect key={i} x={m.x} y={m.y + 0.5} width={m.w} height={2} fill="currentColor" />)}
    </svg>
  );
}
const savedMini = (s: SavedPattern) => (s.type === 'notes' ? <Mini notes={s.notes} length={s.length} /> : <Mini lanes={s.lanes.map((l) => l.lane.steps)} length={s.length} />);
const projectMini = (x: Pattern) => (x.type === 'notes' ? <Mini notes={x.notes} length={x.length} /> : <Mini lanes={Object.values(x.lanes).map((l) => l.steps)} length={x.length} />);

function Group({ title, count, open, toggle, children }: { title: string; count: number; open: boolean; toggle: () => void; children: React.ReactNode }) {
  return (
    <div className="border-b border-line">
      <button className="flex w-full items-center gap-1 py-1.5 text-left hover:text-accent" aria-expanded={open} onClick={toggle}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span className="flex-1 font-medium">{title}</span>
        <span className="num text-[10px] text-dim">{count}</span>
      </button>
      {open && <div className="pb-1">{children}</div>}
    </div>
  );
}

function Row({ name, kind, dragRef, mini, children }: { name: string; kind: 'drum' | 'notes'; dragRef: PatternDrag; mini: React.ReactNode; children: React.ReactNode }) {
  return (
    <div draggable onDragStart={drag(dragRef)} className="mb-1 cursor-grab rounded px-1 py-1 hover:bg-panel" data-testid="pattern-row" title={`${name} (${kind === 'drum' ? 'drums' : 'melody'}) — drag onto the timeline`}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {children}
      </div>
      {mini}
    </div>
  );
}

export function Patterns() {
  const [saved, setSaved] = useState<SavedPattern[]>([]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string[]>(['project']);
  const known = useRef<Set<string> | null>(null);
  const p = useProject();
  const version = useStore((s) => s.patternsVersion);
  const factory = useMemo(factoryPatterns, []);
  const reload = () => window.pulse.patternList().then((list) => {
    // Open the category a newly saved pattern landed in, so that it is in view.
    const fresh = list.filter((x) => known.current && !known.current.has(x.id)).map(savedCategory);
    known.current = new Set(list.map((x) => x.id));
    setSaved(list);
    if (fresh.length) setOpen((o) => [...new Set([...o, ...fresh])]);
  }, (e) => toast((e as Error).message, 'error'));
  useEffect(() => { void reload(); }, [version]);

  const q = query.trim().toLowerCase();
  const match = (name: string, category: string) => !q || name.toLowerCase().includes(q) || category.toLowerCase().includes(q);
  const toggle = (key: string) => setOpen((o) => (o.includes(key) ? o.filter((k) => k !== key) : [...o, key]));
  const remove = async (s: SavedPattern) => {
    const a = await ask('Delete saved pattern?', `"${s.name}" is removed from your patterns. Projects that already use it keep their own copy.`, [{ label: 'Cancel', value: 'no' }, { label: 'Delete', value: 'yes', primary: true }]);
    if (a.value === 'yes') { await window.pulse.patternDelete(s.id); await reload(); }
  };
  /** The track whose sound a project pattern is saved with. */
  const owner = (x: Pattern) => p.tracks.find((t) => t.clips.some((c) => c.patternId === x.id)) ?? p.tracks.find((t) => t.kind === (x.type === 'drum' ? 'drum' : 'synth'));

  const item = (s: SavedPattern, own: boolean) => (
    <Row key={s.id} name={s.name} kind={s.type} dragRef={{ saved: s }} mini={savedMini(s)}>
      {own && <span className="text-[10px] text-warn">mine</span>}
      <button className="btn !h-5" title="Listen (click again to stop)" aria-label={`Listen to ${s.name}`} onClick={() => void previewPattern(s)}><Play size={10} /></button>
      <button className="btn !h-5" title="Add to the timeline" aria-label={`Add ${s.name}`} onClick={() => insertSavedPattern(s, {})}><Plus size={10} /></button>
      {own && <button className="btn !h-5" title="Delete" aria-label={`Delete ${s.name}`} onClick={() => void remove(s)}><Trash2 size={10} /></button>}
    </Row>
  );
  const all = [
    ...[...saved].sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ s, own: true, category: savedCategory(s) })),
    ...factory.map((s) => ({ s, own: false, category: savedCategory(s) })),
  ].filter((x) => match(x.s.name, x.category));
  const here = p.patterns.filter((x) => match(x.name, ''));
  const section = (category: Category) => {
    const found = all.filter((x) => x.category === category);
    if (q && !found.length) return null;
    return (
      <Group key={category} title={category} count={found.length} open={!!q || open.includes(category)} toggle={() => toggle(category)}>
        {found.map((x) => item(x.s, x.own))}
      </Group>
    );
  };

  return (
    <div data-testid="patterns">
      <input className="field mb-2 w-full" placeholder="Search patterns" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="label">Drums</div>
      {CATEGORIES.slice(0, 5).map(section)}
      <div className="label mt-3">Melodies</div>
      {CATEGORIES.slice(5).map(section)}
      <div className="label mt-3">This project</div>
      <Group title="In this project" count={here.length} open={!!q || open.includes('project')} toggle={() => toggle('project')}>
        {!here.length && <p className="text-dim">No patterns yet.</p>}
        {here.map((x) => {
          const track = owner(x);
          return (
            <Row key={x.id} name={x.name} kind={x.type} dragRef={{ project: x.id }} mini={projectMini(x)}>
              {track && <button className="btn !h-5" title="Save to my patterns" aria-label={`Save ${x.name}`} onClick={() => void savePattern(x.id, track.id)}><Save size={10} /></button>}
              <button className="btn !h-5" title="Add to the timeline" aria-label={`Add ${x.name} again`} onClick={() => placeProjectPattern(x.id, {})}><Plus size={10} /></button>
            </Row>
          );
        })}
      </Group>
      <p className="mt-2 text-dim">"Save to library" in the piano roll or drum sequencer adds your own pattern to its category.</p>
    </div>
  );
}
