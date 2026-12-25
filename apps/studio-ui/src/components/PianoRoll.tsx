import { useEffect, useRef, useState } from 'react';
import type { Note, NotePattern } from '../../../../packages/project-model/src/index.ts';
import { newId } from '../../../../packages/project-model/src/index.ts';
import { arpeggiate, chord, generateAcid, generateBass, generateMelody, humanizeNotes, inScale, note, NOTE_NAMES, noteName, parseKey, quantize, readMidi, SCALES, snapToScale, transpose, writeMidi, type ArpMode } from '../../../../packages/sequencer/src/index.ts';
import type { MenuAction } from '../../../desktop/src/ipc-types.ts';
import { activePattern, addSynthTrack, auditionNote, editorFocus, engine, newPatternClip, onFrame, togglePlay } from '../controller.ts';
import { project, redoEdit, run, toast, undoEdit, useProject, useStore } from '../store.ts';
import { PatternBar } from './DrumSequencer.tsx';
import { Commit } from './widgets.tsx';

const ROW = 14;
const KEYS_W = 44;
const VEL_H = 46;
const LOW = 24, HIGH = 96;
const GRIDS = { '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/8T': 1 / 3, '1/16T': 1 / 6 } as const;
/** Two rows of the computer keyboard as a piano octave and a half. */
const TYPING = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p', ';'];

type Drag =
  | { kind: 'move'; beat: number; pitch: number; ids: string[]; base: Note[]; primary: string }
  | { kind: 'size'; ids: string[]; base: Note[]; primary: string }
  | { kind: 'velocity'; base: Note[] }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number };

export function PianoRoll() {
  const p = useProject();
  const selection = useStore((s) => s.selection);
  const trackId = useStore((s) => s.trackId);
  const patternId = useStore((s) => s.patternId);
  void selection; void trackId; void patternId;
  const active = activePattern('synth');
  const pattern = (active?.pattern ?? null) as NotePattern | null;

  const fromKey = parseKey(p.key);
  const [root, setRoot] = useState(fromKey.root);
  const [scale, setScale] = useState(fromKey.scale);
  useEffect(() => { setRoot(fromKey.root); setScale(fromKey.scale); }, [p.id, p.key]);
  const [grid, setGrid] = useState<keyof typeof GRIDS>('1/16');
  const [snapScale, setSnapScale] = useState(true);
  const [stamp, setStamp] = useState(1);
  const [typing, setTyping] = useState(false);
  const [octave, setOctave] = useState(4);
  const [gen, setGen] = useState({ kind: 'acid', density: 0.65, seed: 1 });
  const [picked, setPicked] = useState<string[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [notes, setLocal] = useState<Note[] | null>(null);
  const clipboard = useRef<Note[]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const velocity = useRef<HTMLCanvasElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const lastLength = useRef(0.25);

  const shown = notes ?? pattern?.notes ?? [];
  const beats = pattern?.length ?? 4;
  const pxPerBeat = Math.max(24, (width - KEYS_W) / beats);
  const contentW = KEYS_W + beats * pxPerBeat;
  const rows = HIGH - LOW + 1;
  const g = GRIDS[grid];
  const color = active?.track.color ?? '#a5ec83';

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!pattern]);

  // Centre on the notes whenever another pattern is opened.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !pattern) return;
    const mid = pattern.notes.length ? pattern.notes.reduce((n, x) => n + x.pitch, 0) / pattern.notes.length : 52;
    el.scrollTop = (HIGH - mid) * ROW - el.clientHeight / 2;
    setPicked([]);
  }, [pattern?.id]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !pattern) return;
    c.width = contentW; c.height = rows * ROW;
    const x2 = c.getContext('2d')!;
    for (let i = 0; i < rows; i++) {
      const pitch = HIGH - i, y = i * ROW;
      x2.fillStyle = inScale(pitch, root, scale) ? (((pitch - root) % 12) === 0 ? '#243024' : '#1d2128') : '#14161a';
      x2.fillRect(KEYS_W, y, contentW, ROW - 1);
      const black = NOTE_NAMES[pitch % 12].includes('#');
      x2.fillStyle = black ? '#20242a' : '#c9ccd4';
      x2.fillRect(0, y, KEYS_W - 2, ROW - 1);
      if (pitch % 12 === 0 || pitch % 12 === root) { x2.fillStyle = black ? '#e8eaf0' : '#101216'; x2.font = '9px ui-monospace, Menlo, monospace'; x2.fillText(noteName(pitch), 4, y + 10); }
    }
    for (let i = 0; i * g <= beats + 1e-6; i++) {
      const t = i * g;
      x2.fillStyle = Math.abs(t % 4) < 1e-6 ? '#59606d' : Math.abs(t - Math.round(t)) < 1e-6 ? '#3a414d' : '#252a32';
      x2.fillRect(KEYS_W + t * pxPerBeat, 0, 1, rows * ROW);
    }
    for (const n of shown) {
      const x = KEYS_W + n.start * pxPerBeat, y = (HIGH - n.pitch) * ROW, w = Math.max(3, n.length * pxPerBeat - 1);
      x2.globalAlpha = 0.45 + n.velocity * 0.55;
      x2.fillStyle = picked.includes(n.id) ? '#e8eaf0' : color;
      x2.fillRect(x, y + 1, w, ROW - 2);
      x2.globalAlpha = 1;
      if (n.slide) { x2.fillStyle = '#e7b45d'; x2.fillRect(x, y + 1, 3, ROW - 2); }
    }
    if (drag?.kind === 'box') { x2.strokeStyle = '#a5ec83'; x2.strokeRect(Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0)); }
    const v = velocity.current!;
    v.width = contentW; v.height = VEL_H;
    const x3 = v.getContext('2d')!;
    for (const n of shown) {
      x3.fillStyle = picked.includes(n.id) ? '#e8eaf0' : color;
      x3.fillRect(KEYS_W + n.start * pxPerBeat, VEL_H - n.velocity * (VEL_H - 4), 4, n.velocity * (VEL_H - 4));
    }
    x3.fillStyle = '#9299a6'; x3.font = '10px sans-serif'; x3.fillText('Vel', 8, 26);
  });

  useEffect(() => onFrame(() => {
    const el = head.current;
    const clip = active?.clip;
    if (!el) return;
    let beat = -1;
    if (engine?.playing && pattern) {
      const t = engine.position();
      const c = clip ?? active?.track.clips.find((x) => x.patternId === pattern.id && t >= x.start && t < x.start + x.duration);
      if (c && t >= c.start && t < c.start + c.duration) beat = (((t - c.start + c.offset) * project().bpm) / 60) % pattern.length;
    }
    el.style.display = beat < 0 ? 'none' : 'block';
    el.style.transform = `translateX(${KEYS_W + beat * pxPerBeat}px)`;
  }), [pattern, active?.clip, pxPerBeat]);

  if (!active || !pattern) {
    return (
      <div className="grid flex-1 place-items-center text-dim">
        <button className="btn !px-3" onClick={() => (active ? newPatternClip(active.track.id) : addSynthTrack('Init'))}>{active ? 'New melody pattern' : 'Add a synth track'}</button>
      </div>
    );
  }
  const { track, clip } = active;
  const commit = (next: Note[], key: string | null = null) => run({ type: 'SetNotes', patternId: pattern.id, notes: next }, key);
  const target = () => (picked.length ? pattern.notes.filter((n) => picked.includes(n.id)) : pattern.notes);
  /** Applies `fn` to the selected notes (or all), keeping the rest. */
  const edit = (fn: (n: Note[]) => Note[]) => {
    const chosen = target();
    const ids = new Set(chosen.map((n) => n.id));
    const made = fn(chosen);
    commit([...pattern.notes.filter((n) => !ids.has(n.id)), ...made]);
    if (picked.length) setPicked(made.map((n) => n.id));
  };
  const duplicate = () => {
    const chosen = target();
    if (!chosen.length) return;
    const from = Math.min(...chosen.map((n) => n.start));
    const span = Math.ceil((Math.max(...chosen.map((n) => n.start + n.length)) - from) / g - 1e-6) * g;
    const copies = chosen.map((n) => ({ ...n, id: newId(), start: n.start + span }));
    const end = Math.max(...copies.map((n) => n.start + n.length));
    if (end > pattern.length) run({ type: 'SetPatternLength', patternId: pattern.id, length: Math.ceil(end / 4 - 1e-6) * 4 });
    commit([...pattern.notes, ...copies]);
    setPicked(copies.map((n) => n.id));
  };
  const remove = () => { commit(pattern.notes.filter((n) => !picked.includes(n.id))); setPicked([]); };
  const paste = () => {
    if (!clipboard.current.length) return;
    const copies = clipboard.current.map((n) => ({ ...n, id: newId() }));
    commit([...pattern.notes, ...copies]);
    setPicked(copies.map((n) => n.id));
  };
  const actions: Partial<Record<MenuAction, () => void>> = {
    selectAll: () => setPicked(pattern.notes.map((n) => n.id)),
    copy: () => { clipboard.current = target(); },
    cut: () => { clipboard.current = target(); remove(); },
    paste, duplicate, undo: undoEdit, redo: redoEdit,
    split: () => {},
  };
  const takeFocus = () => { editorFocus.handle = (a) => { const f = actions[a]; f?.(); return !!f; }; };

  const at = (e: { clientX: number; clientY: number }, el: HTMLCanvasElement) => {
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    return { x, y, beat: (x - KEYS_W) / pxPerBeat, pitch: HIGH - Math.floor(y / ROW) };
  };
  const noteAt = (beat: number, pitch: number) => [...shown].reverse().find((n) => n.pitch === pitch && beat >= n.start && beat < n.start + n.length);

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    takeFocus();
    (e.currentTarget.parentElement!.parentElement as HTMLElement).focus({ preventScroll: true });
    const { x, y, beat, pitch } = at(e, e.currentTarget);
    if (x < KEYS_W) return auditionNote(track, pitch);
    const hit = noteAt(beat, pitch);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.button === 2) { if (hit) commit(pattern!.notes.filter((n) => n.id !== hit.id)); return; }
    if (hit) {
      const ids = e.shiftKey ? (picked.includes(hit.id) ? picked.filter((i) => i !== hit.id) : [...picked, hit.id]) : picked.includes(hit.id) ? picked : [hit.id];
      setPicked(ids);
      const nearEnd = (hit.start + hit.length - beat) * pxPerBeat < Math.min(7, (hit.length * pxPerBeat) / 3);
      setDrag(nearEnd ? { kind: 'size', ids, base: pattern!.notes, primary: hit.id } : { kind: 'move', beat, pitch, ids, base: pattern!.notes, primary: hit.id });
      if (!e.shiftKey) auditionNote(track, pitch);
      return;
    }
    if (e.shiftKey || e.metaKey) return setDrag({ kind: 'box', x0: x, y0: y, x1: x, y1: y });
    const start = Math.floor(beat / g) * g;
    if (start < 0 || start >= beats) return;
    const first = snapScale ? snapToScale(pitch, root, scale) : pitch;
    const pitches = stamp === 1 ? [first] : chord(first, root, scale, stamp);
    const made = pitches.map((n) => note(start, Math.max(g, lastLength.current), n, 0.8));
    setPicked(made.map((n) => n.id));
    for (const n of made) auditionNote(track, n.pitch);
    const base = [...pattern!.notes, ...made];
    setLocal(base);
    setDrag({ kind: 'size', ids: made.map((n) => n.id), base, primary: made[0].id });
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drag) return;
    const { x, y, beat, pitch } = at(e, e.currentTarget);
    if (drag.kind === 'box') return setDrag({ ...drag, x1: x, y1: y });
    if (drag.kind === 'velocity') return;
    const main = drag.base.find((n) => n.id === drag.primary)!;
    if (drag.kind === 'size') {
      const end = Math.max(main.start + g, Math.ceil(beat / g - 0.25) * g);
      // A fresh click keeps the last used length until the pointer is actually dragged.
      if (Math.abs(beat - main.start) < g && main.length >= g) return;
      const by = end - (main.start + main.length);
      setLocal(drag.base.map((n) => (drag.ids.includes(n.id) ? { ...n, length: Math.max(g, n.length + by) } : n)));
      return;
    }
    const by = Math.round((beat - drag.beat) / g) * g;
    let semis = pitch - drag.pitch;
    if (snapScale && semis) semis = snapToScale(main.pitch + semis, root, scale) - main.pitch;
    setLocal(drag.base.map((n) => (drag.ids.includes(n.id) ? { ...n, start: Math.max(0, Math.min(beats - g, n.start + by)), pitch: n.pitch + semis } : n)));
  }

  function up() {
    if (drag?.kind === 'box') {
      const [a, b] = [drag.x0, drag.x1].sort((m, n) => m - n).map((v) => (v - KEYS_W) / pxPerBeat);
      const [hi, lo] = [drag.y0, drag.y1].sort((m, n) => m - n).map((v) => HIGH - Math.floor(v / ROW));
      setPicked(pattern!.notes.filter((n) => n.start < b && n.start + n.length > a && n.pitch <= hi && n.pitch >= lo).map((n) => n.id));
    } else if (notes) {
      const main = drag && 'primary' in drag ? notes.find((n) => n.id === drag.primary) : null;
      if (main && drag?.kind === 'size') lastLength.current = main.length;
      commit(notes);
    }
    setLocal(null);
    setDrag(null);
  }

  const setVelocity = (e: React.PointerEvent<HTMLCanvasElement>, key: string) => {
    const { x, y } = at(e, e.currentTarget);
    const v = Math.max(0.05, Math.min(1, 1 - (y - 4) / (VEL_H - 4)));
    const hit = pattern.notes.filter((n) => Math.abs(KEYS_W + n.start * pxPerBeat + 2 - x) < 5);
    if (!hit.length) return;
    const ids = hit.some((n) => picked.includes(n.id)) ? picked : hit.map((n) => n.id);
    commit(pattern.notes.map((n) => (ids.includes(n.id) ? { ...n, velocity: v } : n)), key);
  };
  const velocityKey = useRef('');

  function keys(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (typing && !e.metaKey && !e.ctrlKey) {
      const k = e.key.toLowerCase(), i = TYPING.indexOf(k);
      if (i >= 0) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) auditionNote(track, 12 * (octave + 1) + i, 0.5); return; }
      if (k === 'z' || k === 'x') { e.stopPropagation(); return setOctave(Math.max(1, Math.min(7, octave + (k === 'z' ? -1 : 1)))); }
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.stopPropagation(); e.preventDefault(); remove(); }
    else if (e.key.startsWith('Arrow') && picked.length) {
      e.stopPropagation(); e.preventDefault();
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const d = e.key === 'ArrowUp' ? 1 : -1;
        edit((n) => (e.shiftKey ? transpose(n, 12 * d) : n.map((x) => ({ ...x, pitch: snapScale ? snapToScale(x.pitch + d * (inScale(x.pitch + d, root, scale) ? 1 : 2), root, scale) : x.pitch + d }))));
      } else edit((n) => n.map((x) => ({ ...x, start: Math.max(0, x.start + (e.key === 'ArrowRight' ? g : -g)) })));
    } else if (e.code === 'Space') { e.preventDefault(); e.stopPropagation(); void togglePlay(); }
  }

  const generate = () => {
    const base = 12 * (gen.kind === 'bass' ? 2 : gen.kind === 'acid' ? 3 : 5) + root;
    const s = { base, scale, length: pattern.length, density: gen.density, accent: 0.3, slide: 0.2, randomness: 0.35, seed: gen.seed };
    commit((gen.kind === 'acid' ? generateAcid : gen.kind === 'bass' ? generateBass : generateMelody)(s));
    setPicked([]);
    setGen({ ...gen, seed: gen.seed + 1 });
  };
  const importMidi = async () => {
    try {
      const data = await window.pulse.midiOpen();
      if (!data) return;
      const found = readMidi(data).filter((n) => n.start < 256).map((n) => ({ ...n, length: Math.min(n.length, 256 - n.start) }));
      if (!found.length) return toast('That MIDI file has no notes.', 'warn');
      const length = Math.min(256, Math.ceil(Math.max(...found.map((n) => n.start + n.length)) / 4) * 4);
      run([{ type: 'SetPatternLength', patternId: pattern.id, length }, { type: 'SetNotes', patternId: pattern.id, notes: found }]);
      toast(`Imported ${found.length} notes.`);
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  const exportMidi = async () => {
    try {
      const file = await window.pulse.midiSave(pattern.name, writeMidi(pattern.notes, p.bpm));
      if (file) toast(`Saved ${file}`);
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const slideOn = picked.length > 0 && target().every((n) => n.slide);
  return (
    <div className="flex min-h-0 flex-1 flex-col outline-none" data-testid="piano-roll" tabIndex={0} onKeyDown={keys} onFocus={takeFocus}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) editorFocus.handle = null; }}>
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-2 py-1 whitespace-nowrap [&>*]:shrink-0">
        <PatternBar track={track} type="notes" patternId={pattern.id} clipId={clip?.id ?? null} />
        <span className="label ml-2">Bars</span>
        <Commit className="num w-10" aria-label="Pattern bars" value={pattern.length / 4} onCommit={(v) => Number(v) > 0 && run({ type: 'SetPatternLength', patternId: pattern.id, length: Number(v) * 4 })} />
        <select className="field" aria-label="Note grid" value={grid} onChange={(e) => setGrid(e.target.value as keyof typeof GRIDS)}>{Object.keys(GRIDS).map((k) => <option key={k}>{k}</option>)}</select>
        <select className="field" aria-label="Scale root" value={root} onChange={(e) => setRoot(Number(e.target.value))}>{NOTE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select>
        <select className="field" aria-label="Scale" value={scale} onChange={(e) => setScale(e.target.value)}>{Object.keys(SCALES).map((k) => <option key={k}>{k}</option>)}</select>
        <label className="flex items-center gap-1 text-dim"><input type="checkbox" checked={snapScale} onChange={(e) => setSnapScale(e.target.checked)} />Snap to scale</label>
        <select className="field" aria-label="Chord stamp" value={stamp} onChange={(e) => setStamp(Number(e.target.value))}><option value={1}>Single note</option><option value={3}>Triad</option><option value={4}>7th chord</option></select>
        <span className="mx-1 h-4 w-px bg-line" />
        <button className="btn" title="Down an octave" onClick={() => edit((n) => transpose(n, -12))}>−12</button>
        <button className="btn" title="Down a semitone" onClick={() => edit((n) => transpose(n, -1))}>−1</button>
        <button className="btn" title="Up a semitone" onClick={() => edit((n) => transpose(n, 1))}>+1</button>
        <button className="btn" title="Up an octave" onClick={() => edit((n) => transpose(n, 12))}>+12</button>
        <button className="btn" onClick={() => edit((n) => quantize(n, g))}>Quantize</button>
        <button className="btn" onClick={() => edit((n) => humanizeNotes(n, Date.now() % 1e6))}>Humanize</button>
        <select className="field" aria-label="Arpeggiate" value="" onChange={(e) => e.target.value && edit((n) => arpeggiate(n, g, e.target.value as ArpMode))}>
          <option value="">Arpeggiate…</option><option value="up">Up</option><option value="down">Down</option><option value="updown">Up-down</option>
        </select>
        <button className={`btn ${slideOn ? 'btn-on' : ''}`} disabled={!picked.length} title="Slide into the selected notes (mono synths)" onClick={() => edit((n) => n.map((x) => ({ ...x, slide: !slideOn })))}>Slide</button>
        <button className="btn" disabled={!pattern.notes.length} title="Duplicate (⌘D)" onClick={duplicate}>Duplicate</button>
        <span className="mx-1 h-4 w-px bg-line" />
        <select className="field" aria-label="Generator" value={gen.kind} onChange={(e) => setGen({ ...gen, kind: e.target.value })}><option value="acid">Acid line</option><option value="bass">Bassline</option><option value="melody">Melody</option></select>
        <button className="btn" data-testid="generate-notes" title="Replace the pattern with a generated line" onClick={generate}>Generate</button>
        <label className="text-[10px] text-dim">Density<input type="range" className="w-14" min={0} max={1} step={0.05} value={gen.density} onChange={(e) => setGen({ ...gen, density: Number(e.target.value) })} /></label>
        <label className="text-[10px] text-dim">Seed <Commit className="num w-12" value={gen.seed} onCommit={(v) => setGen({ ...gen, seed: Math.floor(Number(v)) || 0 })} /></label>
        <button className="btn" data-testid="midi-import" onClick={() => void importMidi()}>Import MIDI</button>
        <button className="btn" data-testid="midi-export" disabled={!pattern.notes.length} onClick={() => void exportMidi()}>Export MIDI</button>
        <button className={`btn ${typing ? 'btn-on' : ''}`} title="Play with the computer keyboard (A–; keys, Z/X octave)" onClick={(e) => { setTyping(!typing); (e.currentTarget.closest('[tabindex]') as HTMLElement).focus(); }}>Keys C{octave}</button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width: contentW }}>
          <canvas ref={canvas} data-testid="notes-canvas" className="block touch-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onContextMenu={(e) => e.preventDefault()} />
          <div ref={head} className="pointer-events-none absolute top-0 bottom-0 left-0 hidden w-px bg-ink" />
          <canvas ref={velocity} data-testid="velocity-canvas" className="sticky bottom-0 block touch-none border-t border-line bg-bg2"
            onPointerDown={(e) => { takeFocus(); velocityKey.current = `vel-${Date.now()}`; e.currentTarget.setPointerCapture(e.pointerId); setVelocity(e, velocityKey.current); }}
            onPointerMove={(e) => e.buttons && setVelocity(e, velocityKey.current)} />
        </div>
      </div>
    </div>
  );
}
