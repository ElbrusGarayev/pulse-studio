import { useEffect, useMemo, useRef, useState } from 'react';
import { CopyPlus, Plus, Scissors, Trash2, ZoomIn, ZoomOut, ArrowRightFromLine, Flag } from 'lucide-react';
import { applyCommand, type Command } from '../../../../packages/command-engine/src/index.ts';
import { barSeconds, beatSeconds, gridSeconds, GRIDS, projectEnd, snapTime, type Clip, type Grid, type Project } from '../../../../packages/project-model/src/index.ts';
import { LIBRARY_DRAG } from './Library.tsx';
import { PATTERN_DRAG, type PatternDrag } from './Patterns.tsx';
import { SYNTH_PRESETS } from '../../../../packages/instruments/src/index.ts';
import {
  addAudioTrack, addDrumTrack, addSynthTrack, dropLibrary, newPatternClip, openClipEditor, addMarker, buffers, insertSavedPattern, placeProjectPattern, copySelection, crossfadeSelection, deleteSelection, duplicateSelection, importDropped, loopSelection,
  missing, normalizeClip, onFrame, paste, peaks, placeAsset, playhead, seek, splitAtPlayhead,
} from '../controller.ts';
import { ask, get, run, set, useProject, useStore } from '../store.ts';
import { ASSET_DRAG } from './Sidebar.tsx';
import { Commit, formatDb, formatPan } from './widgets.tsx';

const RULER = 40;
const HEADER = 180;

type Drag =
  | { kind: 'move'; x: number; y: number; primary: string; ids: string[]; dt: number; lanes: number; moved: boolean }
  | { kind: 'trim-start' | 'trim-end' | 'fade-in' | 'fade-out'; id: string; time: number }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; moved: boolean };

const laneTop = (p: Project, i: number) => p.tracks.slice(0, i).reduce((n, t) => n + t.height, 0);
function laneAt(p: Project, y: number) {
  let top = 0;
  for (let i = 0; i < p.tracks.length; i++) { top += p.tracks[i].height; if (y < top) return i; }
  return -1;
}

/** Edit commands that the current drag stands for. Used both to preview and to commit. */
function dragCommands(p: Project, d: Drag): Command[] {
  if (d.kind === 'move') {
    if (!d.moved) return [];
    return [{
      type: 'MoveClips',
      moves: d.ids.flatMap((id) => {
        const i = p.tracks.findIndex((t) => t.clips.some((c) => c.id === id));
        if (i < 0) return [];
        const c = p.tracks[i].clips.find((x) => x.id === id)!;
        return [{ clipId: id, start: c.start + d.dt, trackId: p.tracks[i + d.lanes]?.id }];
      }),
    }];
  }
  if (d.kind === 'trim-start') return [{ type: 'TrimClip', clipId: d.id, edge: 'start', time: d.time }];
  if (d.kind === 'trim-end') return [{ type: 'TrimClip', clipId: d.id, edge: 'end', time: d.time }];
  if (d.kind === 'fade-in' || d.kind === 'fade-out') {
    const c = p.tracks.flatMap((t) => t.clips).find((x) => x.id === d.id);
    if (!c) return [];
    return [{ type: 'SetClip', clipId: d.id, patch: d.kind === 'fade-in' ? { fadeIn: Math.max(0, d.time - c.start) } : { fadeOut: Math.max(0, c.start + c.duration - d.time) } }];
  }
  return [];
}

export function drawWave(g: CanvasRenderingContext2D, assetId: string, offset: number, gain: number, x: number, w: number, y: number, h: number, secondsPerPx: number, clipFrom: number, clipTo: number) {
  const levels = peaks.get(assetId), buffer = buffers.get(assetId);
  if (!levels || !buffer) return;
  const perPx = secondsPerPx * buffer.sampleRate;
  const level = [...levels].reverse().find((l) => l.block <= perPx);
  const mid = y + h / 2, amp = h / 2;
  g.beginPath();
  for (let px = Math.max(Math.floor(x), clipFrom); px < Math.min(x + w, clipTo); px++) {
    const a = (offset + (px - x) * secondsPerPx) * buffer.sampleRate, b = a + perPx;
    let lo = 0, hi = 0;
    if (level) {
      for (let i = Math.max(0, Math.floor(a / level.block)); i < Math.min(level.data.length / 2, Math.ceil(b / level.block)); i++) {
        lo = Math.min(lo, level.data[i * 2]);
        hi = Math.max(hi, level.data[i * 2 + 1]);
      }
    } else {
      const data = buffer.getChannelData(0);
      for (let i = Math.max(0, Math.floor(a)); i <= Math.min(data.length - 1, b); i++) { lo = Math.min(lo, data[i]); hi = Math.max(hi, data[i]); }
    }
    const top = mid - Math.min(1, hi * gain) * amp, bottom = mid - Math.max(-1, lo * gain) * amp;
    g.rect(px, top, 1, Math.max(1, bottom - top));
  }
  g.fill();
}

/** Miniature of a pattern, repeated across its clip. */
function drawPattern(g: CanvasRenderingContext2D, p: Project, c: Clip, x: number, w: number, y: number, h: number, pxPerSec: number, limit: number) {
  const pat = p.patterns.find((q) => q.id === c.patternId);
  if (!pat || h < 6) return;
  const beat = 60 / p.bpm;
  const span = (pat.type === 'drum' ? pat.length / 4 : pat.length) * beat;
  const first = Math.max(0, Math.floor((Math.max(0, -x) / pxPerSec + c.offset) / span));
  for (let rep = first; ; rep++) {
    const zero = x + (rep * span - c.offset) * pxPerSec;
    if (zero >= Math.min(x + w, limit)) break;
    g.fillRect(zero, y, 1, h);
    if (pat.type === 'drum') {
      const lanes = Object.values(pat.lanes);
      const sw = (span / pat.length) * pxPerSec;
      if (sw < 0.4) continue;
      lanes.forEach((lane, row) => {
        for (let i = 0; i < pat.length; i++) {
          if (lane.steps[i % lane.length] && zero + i * sw >= x - 0.5 && zero + i * sw < x + w) g.fillRect(zero + i * sw, y + (row / lanes.length) * h, Math.max(1, sw - 1), Math.max(1, h / lanes.length - 1));
        }
      });
    } else if (pat.notes.length) {
      const hi = Math.max(...pat.notes.map((n) => n.pitch)), lo = Math.min(...pat.notes.map((n) => n.pitch));
      for (const n of pat.notes) {
        const nx = zero + n.start * beat * pxPerSec;
        if (n.start < pat.length && nx >= x - 0.5 && nx < x + w) g.fillRect(nx, y + ((hi - n.pitch) / Math.max(12, hi - lo + 1)) * (h - 2), Math.max(1, Math.min(n.length * beat * pxPerSec - 1, x + w - nx)), 2);
      }
    }
  }
}

function sizeCanvas(c: HTMLCanvasElement, w: number, h: number) {
  const dpr = devicePixelRatio;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = `${w}px`; c.style.height = `${h}px`; }
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

/** Vertical grid lines: never closer than 8 px. */
function gridLines(p: Project, scrollX: number, pxPerSec: number, width: number, fn: (x: number, level: 'bar' | 'beat', barNo: number) => void) {
  const bar = barSeconds(p), beat = beatSeconds(p);
  const useBeats = beat * pxPerSec >= 8;
  const skip = useBeats ? 1 : Math.max(1, 2 ** Math.ceil(Math.log2(8 / (bar * pxPerSec))));
  const step = useBeats ? beat : bar * skip;
  for (let i = Math.floor(scrollX / pxPerSec / step); ; i++) {
    const t = i * step, x = t * pxPerSec - scrollX;
    if (x > width) break;
    const isBar = Math.abs(t / bar - Math.round(t / bar)) < 1e-6;
    fn(Math.round(x) + 0.5, isBar ? 'bar' : 'beat', Math.round(t / bar) + 1);
  }
}

function TrackHeader({ id }: { id: string }) {
  const track = useProject().tracks.find((t) => t.id === id)!;
  const selected = useStore((s) => s.trackId === id);
  const patch = (value: Partial<typeof track>, key: string | null = null) => run({ type: 'SetTrack', trackId: id, patch: value }, key);
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    const index = get().history.present.tracks.findIndex((t) => t.id === id);
    set({ trackId: id, menu: { x: e.clientX, y: e.clientY, items: [
      { label: 'Duplicate track', run: () => run({ type: 'DuplicateTrack', trackId: id }) },
      { label: 'Move up', run: () => run({ type: 'ReorderTrack', trackId: id, toIndex: index - 1 }), disabled: index === 0 },
      { label: 'Move down', run: () => run({ type: 'ReorderTrack', trackId: id, toIndex: index + 1 }), disabled: index === get().history.present.tracks.length - 1 },
      { label: 'Delete track', run: () => run({ type: 'DeleteTrack', trackId: id }) },
    ] } });
  };
  return (
    <div data-testid="track-header" className={`flex flex-col justify-center gap-1 overflow-hidden border-b border-l-4 border-b-line px-2 ${selected ? 'bg-panel' : 'bg-bg2'}`}
      style={{ height: track.height, borderLeftColor: track.color }} onPointerDown={() => set({ trackId: id })} onContextMenu={menu}>
      <div className="flex items-center gap-1">
        <Commit className="min-w-0 flex-1 !border-transparent !bg-transparent font-medium" aria-label="Track name" value={track.name} onCommit={(v) => v.trim() && patch({ name: v.trim().slice(0, 60) })} />
        {track.kind !== 'audio' && <span className="label">{track.kind}</span>}
      </div>
      <div className="flex items-center gap-1">
        <button className={`btn !h-5 ${track.mute ? '!border-warn !bg-warn !text-bg' : ''}`} title="Mute" aria-pressed={track.mute} data-testid="mute" onClick={() => patch({ mute: !track.mute })}>M</button>
        <button className={`btn !h-5 ${track.solo ? 'btn-on' : ''}`} title="Solo" aria-pressed={track.solo} data-testid="solo" onClick={() => patch({ solo: !track.solo })}>S</button>
        <input type="range" className="min-w-0 flex-1" min={-60} max={6} step={0.1} value={Math.max(-60, track.volumeDb)} title={`Volume ${formatDb(track.volumeDb)} dB (double-click: 0)`} aria-label="Track volume"
          onChange={(e) => patch({ volumeDb: Number(e.target.value) <= -60 ? -90 : Number(e.target.value) }, `vol-${id}`)} onDoubleClick={() => patch({ volumeDb: 0 })} />
      </div>
      {track.height >= 72 && (
        <div className="flex items-center gap-1">
          <span className="label w-6">Pan</span>
          <input type="range" className="min-w-0 flex-1" min={-1} max={1} step={0.01} value={track.pan} aria-label="Track pan" onChange={(e) => patch({ pan: Number(e.target.value) }, `pan-${id}`)} onDoubleClick={() => patch({ pan: 0 })} />
          <span className="num w-7 text-right text-[10px] text-dim">{formatPan(track.pan)}</span>
        </div>
      )}
    </div>
  );
}

export function Timeline() {
  const p = useProject();
  const { grid, pxPerSec, scrollX, scrollY, selection, trackId, assetsVersion, follow } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLCanvasElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 300 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const update = (d: Drag | null) => { dragRef.current = d; setDrag(d); };

  const view = useMemo(() => (drag ? dragCommands(p, drag).reduce(applyCommand, p) : p), [p, drag]);
  const width = Math.max(50, size.w);
  const height = Math.max(50, size.h - RULER);
  const total = Math.max(projectEnd(p), p.loop.end, barSeconds(p) * 32) + barSeconds(p) * 8;
  const maxScrollX = Math.max(0, total * pxPerSec - width);
  const tracksHeight = p.tracks.reduce((n, t) => n + t.height, 0);
  const maxScrollY = Math.max(0, tracksHeight + 40 - height);

  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth - HEADER, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { if (scrollY > maxScrollY) set({ scrollY: maxScrollY }); }, [scrollY, maxScrollY]);

  // Wheel: scroll; with ⌘/Ctrl (or pinch) zoom around the pointer.
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = get();
      if (e.metaKey || e.ctrlKey) {
        const x = Math.max(0, e.clientX - el.getBoundingClientRect().left - HEADER);
        const next = Math.min(4000, Math.max(1, s.pxPerSec * Math.exp(-e.deltaY * 0.01)));
        const t = (s.scrollX + x) / s.pxPerSec;
        set({ pxPerSec: next, scrollX: Math.max(0, t * next - x) });
      } else {
        const dx = e.shiftKey ? e.deltaY : e.deltaX, dy = e.shiftKey ? 0 : e.deltaY;
        set({ scrollX: Math.max(0, s.scrollX + dx), scrollY: Math.max(0, s.scrollY + dy) });
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  useEffect(() => onFrame(() => {
    const s = get();
    const x = playhead() * s.pxPerSec - s.scrollX;
    const w = box.current!.clientWidth - HEADER;
    if (s.playing && s.follow && (x > w - 20 || x < 0)) set({ scrollX: Math.max(0, playhead() * s.pxPerSec - 40) });
    head.current!.style.transform = `translateX(${x}px)`;
    head.current!.style.display = x >= 0 && x <= w ? 'block' : 'none';
  }), []);

  // Ruler
  useEffect(() => {
    const g = sizeCanvas(ruler.current!, width, RULER);
    g.font = '10px ui-monospace, Menlo, monospace';
    let lastLabel = -100;
    gridLines(view, scrollX, pxPerSec, width, (x, level, barNo) => {
      g.fillStyle = level === 'bar' ? '#4a515e' : '#303640';
      g.fillRect(x - 0.5, level === 'bar' ? 26 : 34, 1, 14);
      if (level === 'bar' && x - lastLabel > 32) { g.fillStyle = '#9299a6'; g.fillText(String(barNo), x + 3, 34); lastLabel = x; }
    });
    const lx = view.loop.start * pxPerSec - scrollX, lw = (view.loop.end - view.loop.start) * pxPerSec;
    g.fillStyle = view.loop.enabled ? '#a5ec83' : '#59606d';
    g.fillRect(lx, 0, lw, 6);
    g.fillRect(lx, 0, 2, 12);
    g.fillRect(lx + lw - 2, 0, 2, 12);
    for (const m of view.markers) {
      const x = m.time * pxPerSec - scrollX;
      if (x < -100 || x > width) continue;
      g.fillStyle = '#e7b45d';
      g.fillRect(x, 10, 1, 30);
      g.fillText(m.name, x + 4, 19);
    }
  }, [view, width, scrollX, pxPerSec]);

  // Lanes
  useEffect(() => {
    const g = sizeCanvas(lanes.current!, width, height);
    let y = -scrollY;
    for (const t of view.tracks) {
      g.fillStyle = t.id === trackId ? '#1c2026' : '#14171b';
      g.fillRect(0, y, width, t.height);
      y += t.height;
    }
    gridLines(view, scrollX, pxPerSec, width, (x, level) => {
      g.fillStyle = level === 'bar' ? '#303640' : '#1f232a';
      g.fillRect(x - 0.5, 0, 1, height);
    });
    y = -scrollY;
    const anySolo = view.tracks.some((t) => t.solo);
    for (const t of view.tracks) {
      g.fillStyle = '#303640';
      g.fillRect(0, y + t.height - 1, width, 1);
      const silent = t.mute || (anySolo && !t.solo);
      for (const c of t.clips) {
        const x = c.start * pxPerSec - scrollX, w = Math.max(2, c.duration * pxPerSec);
        if (x + w < 0 || x > width || y + t.height < 0 || y > height) continue;
        const top = y + 2, h = t.height - 5;
        const sel = selection.includes(c.id);
        g.globalAlpha = silent ? 0.4 : 1;
        g.fillStyle = `${t.color}${sel ? '55' : '2e'}`;
        g.fillRect(x, top, w, h);
        g.fillStyle = t.color;
        g.fillRect(x, top, w, 13);
        if (c.assetId) drawWave(g, c.assetId, c.offset, 10 ** (c.gainDb / 20), x, w, top + 14, h - 15, 1 / pxPerSec, 0, width);
        else drawPattern(g, view, c, x, w, top + 15, h - 18, pxPerSec, width);
        g.save();
        g.beginPath();
        g.rect(x, top, w, h);
        g.clip();
        g.fillStyle = '#101216';
        g.font = '10px "Inter Variable", sans-serif';
        const label = `${c.name}${c.gainDb ? `  ${formatDb(c.gainDb)} dB` : ''}${c.assetId && missing.has(c.assetId) ? '  — AUDIO MISSING' : ''}`;
        g.fillText(label, Math.max(x, 0) + 4, top + 10);
        g.strokeStyle = '#e8eaf0';
        g.beginPath();
        if (c.fadeIn > 0) { g.moveTo(x, top + h); g.lineTo(x + c.fadeIn * pxPerSec, top + 14); }
        if (c.fadeOut > 0) { g.moveTo(x + w - c.fadeOut * pxPerSec, top + 14); g.lineTo(x + w, top + h); }
        g.stroke();
        if (sel && w > 24) {
          g.fillStyle = '#e8eaf0';
          g.fillRect(x + c.fadeIn * pxPerSec - 3, top + 13, 6, 6);
          g.fillRect(x + w - c.fadeOut * pxPerSec - 3, top + 13, 6, 6);
        }
        g.restore();
        g.strokeStyle = sel ? '#e8eaf0' : '#101216';
        g.strokeRect(x + 0.5, top + 0.5, w - 1, h - 1);
        g.globalAlpha = 1;
      }
      y += t.height;
    }
    if (view.loop.enabled) {
      g.fillStyle = '#a5ec8310';
      g.fillRect(view.loop.start * pxPerSec - scrollX, 0, (view.loop.end - view.loop.start) * pxPerSec, height);
    }
    if (drag?.kind === 'marquee') {
      g.strokeStyle = '#a5ec83';
      g.strokeRect(Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1) - scrollY, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
    }
  }, [view, width, height, scrollX, scrollY, pxPerSec, selection, trackId, assetsVersion, drag]);

  /** Snap to the grid, or to a nearby clip edge. */
  const snap = (t: number, exclude: string[] = [], bypass = false) => {
    if (bypass || grid === 'off') return Math.max(0, t);
    let best = snapTime(p, grid, t);
    let dist = Math.abs(best - t);
    for (const tr of p.tracks) for (const c of tr.clips) {
      if (exclude.includes(c.id)) continue;
      for (const edge of [c.start, c.start + c.duration]) {
        const d = Math.abs(edge - t);
        if (d < dist && d * pxPerSec < 8) { best = edge; dist = d; }
      }
    }
    return Math.max(0, best);
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const r = lanes.current!.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top + get().scrollY;
    return { x, y, t: (x + get().scrollX) / get().pxPerSec };
  };

  function hit(x: number, y: number): { clip: Clip; zone: 'move' | 'trim-start' | 'trim-end' | 'fade-in' | 'fade-out' } | null {
    const i = laneAt(p, y);
    if (i < 0) return null;
    const inLane = y - laneTop(p, i);
    for (const clip of [...p.tracks[i].clips].reverse()) {
      const x0 = clip.start * pxPerSec - scrollX, x1 = x0 + clip.duration * pxPerSec;
      if (x < x0 - 2 || x > x1 + 2) continue;
      if (selection.includes(clip.id) && inLane >= 13 && inLane <= 24) {
        if (Math.abs(x - (x0 + clip.fadeIn * pxPerSec)) <= 5) return { clip, zone: 'fade-in' };
        if (Math.abs(x - (x1 - clip.fadeOut * pxPerSec)) <= 5) return { clip, zone: 'fade-out' };
      }
      const edge = Math.min(6, (x1 - x0) / 4);
      return { clip, zone: x - x0 <= edge ? 'trim-start' : x1 - x <= edge ? 'trim-end' : 'move' };
    }
    return null;
  }

  function down(e: React.PointerEvent) {
    const { x, y, t } = local(e);
    const h = hit(x, y);
    const lane = laneAt(p, y);
    if (lane >= 0) set({ trackId: p.tracks[lane].id });
    if (e.button === 2) {
      if (h && !selection.includes(h.clip.id)) set({ selection: [h.clip.id] });
      return;
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    if (!h) {
      if (!e.shiftKey) set({ selection: [] });
      return update({ kind: 'marquee', x0: x, y0: y, x1: x, y1: y, moved: false });
    }
    if (e.shiftKey) {
      set({ selection: selection.includes(h.clip.id) ? selection.filter((i) => i !== h.clip.id) : [...selection, h.clip.id] });
      return;
    }
    const ids = selection.includes(h.clip.id) ? selection : [h.clip.id];
    set({ selection: ids });
    if (h.zone === 'move') update({ kind: 'move', x, y, primary: h.clip.id, ids, dt: 0, lanes: 0, moved: false });
    else update({ kind: h.zone, id: h.clip.id, time: h.zone === 'trim-start' ? h.clip.start : h.zone === 'trim-end' ? h.clip.start + h.clip.duration : h.zone === 'fade-in' ? h.clip.start + h.clip.fadeIn : t });
  }

  function move(e: React.PointerEvent) {
    const d = dragRef.current;
    const { x, y, t } = local(e);
    if (!d) {
      const zone = hit(x, y)?.zone;
      lanes.current!.style.cursor = !zone ? 'default' : zone === 'move' ? 'grab' : zone.startsWith('trim') ? 'ew-resize' : 'pointer';
      return;
    }
    if (d.kind === 'marquee') {
      const moved = d.moved || Math.abs(x - d.x0) + Math.abs(y - d.y0) > 4;
      update({ ...d, x1: x, y1: y, moved });
    } else if (d.kind === 'move') {
      if (!d.moved && Math.abs(x - d.x) < 4 && Math.abs(y - d.y) < 8) return;
      const items = p.tracks.flatMap((tr, lane) => tr.clips.filter((c) => d.ids.includes(c.id)).map((c) => ({ c, lane })));
      const main = items.find((i) => i.c.id === d.primary)!;
      const wanted = main.c.start + (x - d.x) / pxPerSec;
      // Either edge of the dragged clip may catch the grid.
      const a = snap(wanted, d.ids, e.altKey), b = snap(wanted + main.c.duration, d.ids, e.altKey) - main.c.duration;
      const start = b >= 0 && Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a;
      const dt = Math.max(start - main.c.start, -Math.min(...items.map((i) => i.c.start)));
      const target = laneAt(p, y);
      const lanesBy = target < 0 ? d.lanes : Math.max(-Math.min(...items.map((i) => i.lane)), Math.min(p.tracks.length - 1 - Math.max(...items.map((i) => i.lane)), target - main.lane));
      // Audio stays on audio tracks, patterns on their instrument.
      const fits = items.every((i) => p.tracks[i.lane + lanesBy].kind === p.tracks[i.lane].kind);
      update({ ...d, dt, lanes: fits ? lanesBy : d.lanes, moved: true });
    } else {
      update({ ...d, time: d.kind.startsWith('trim') ? snap(t, [d.id], e.altKey) : t });
    }
  }

  function up(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    update(null);
    if (d.kind === 'marquee') {
      if (!d.moved) return void seek(snap(local(e).t, [], e.altKey));
      const [ax, bx] = [d.x0, d.x1].sort((m, n) => m - n).map((v) => (v + scrollX) / pxPerSec);
      const [ay, by] = [d.y0, d.y1].sort((m, n) => m - n);
      const found = p.tracks.flatMap((tr, i) => {
        const top = laneTop(p, i);
        return top < by && top + tr.height > ay ? tr.clips.filter((c) => c.start < bx && c.start + c.duration > ax).map((c) => c.id) : [];
      });
      set({ selection: [...new Set([...get().selection, ...found])] });
    } else run(dragCommands(p, d));
  }

  function clipMenu(e: React.MouseEvent) {
    e.preventDefault();
    const { x, y } = local(e);
    const h = hit(x, y);
    const has = get().selection.length > 0;
    set({ menu: { x: e.clientX, y: e.clientY, items: h ? [
      { label: 'Split at playhead', run: splitAtPlayhead },
      { label: 'Copy', run: copySelection },
      { label: 'Duplicate', run: duplicateSelection, disabled: !has },
      { label: 'Delete', run: deleteSelection, disabled: !has },
      ...(h.clip.assetId
        ? [{ label: 'Normalize gain', run: () => normalizeClip(h.clip.id) }]
        : [{ label: 'Edit pattern', run: () => openClipEditor(h.clip.id) }, { label: 'Make pattern unique', run: () => run({ type: 'MakePatternUnique', clipId: h.clip.id }) }]),
      { label: 'Crossfade selected', run: crossfadeSelection, disabled: get().selection.length !== 2 },
      { label: 'Loop selection', run: loopSelection },
    ] : [{ label: 'Paste at playhead', run: paste, disabled: !get().clipboard.length }] } });
  }

  function rulerDown(e: React.PointerEvent) {
    const r = ruler.current!.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const time = (ev: { clientX: number }) => (ev.clientX - r.left + get().scrollX) / get().pxPerSec;
    const marker = p.markers.find((m) => y > 8 && Math.abs(m.time * pxPerSec - scrollX + 20 - x) < 24);
    if (e.button === 2) {
      e.preventDefault();
      set({ menu: { x: e.clientX, y: e.clientY, items: marker ? [
        { label: `Rename "${marker.name}"`, run: () => void ask('Rename marker', '', [{ label: 'Cancel', value: 'no' }, { label: 'Rename', value: 'ok', primary: true }], marker.name).then((a) => a.value === 'ok' && a.text.trim() && run({ type: 'SetMarker', markerId: marker.id, name: a.text.trim() })) },
        { label: 'Delete marker', run: () => run({ type: 'DeleteMarker', markerId: marker.id }) },
      ] : [{ label: 'Add marker here', run: () => addMarker(snap(time(e))) }] } });
      return;
    }
    const lx = p.loop.start * pxPerSec - scrollX, rx = p.loop.end * pxPerSec - scrollX;
    const edge = y < 13 && Math.abs(x - lx) < 6 ? 'start' : y < 13 && Math.abs(x - rx) < 6 ? 'end' : null;
    const creating = y < 13 && !edge;
    const origin = snap(time(e), [], e.altKey);
    const key = `loop-${Date.now()}`;
    if (!edge && !creating) seek(origin);
    const moveTo = (ev: PointerEvent) => {
      const t = snap(time(ev), [], ev.altKey);
      if (edge) run({ type: 'SetLoop', patch: edge === 'start' ? { start: Math.min(t, p.loop.end - 0.05) } : { end: t } }, key);
      else if (creating && Math.abs(t - origin) > 0.01) run({ type: 'SetLoop', patch: { enabled: true, start: Math.min(origin, t), end: Math.max(origin, t) } }, key);
      else if (!creating) seek(t);
    };
    const end = () => { removeEventListener('pointermove', moveTo); removeEventListener('pointerup', end); };
    addEventListener('pointermove', moveTo);
    addEventListener('pointerup', end);
  }

  function drop(e: React.DragEvent) {
    e.preventDefault();
    const { y, t } = local(e);
    const lane = laneAt(p, y);
    const target = { trackId: lane >= 0 ? p.tracks[lane].id : undefined, time: snap(t) };
    const asset = e.dataTransfer.getData(ASSET_DRAG);
    const sample = e.dataTransfer.getData(LIBRARY_DRAG);
    const audioOnly = lane >= 0 && p.tracks[lane].kind !== 'audio' ? { ...target, trackId: undefined } : target;
    const pattern = e.dataTransfer.getData(PATTERN_DRAG);
    if (pattern) {
      const ref = JSON.parse(pattern) as PatternDrag;
      if ('project' in ref) placeProjectPattern(ref.project, target);
      else insertSavedPattern(ref.saved, target);
    }
    else if (sample) { const { ref, name } = JSON.parse(sample); void dropLibrary(ref, name, audioOnly); }
    else if (asset) placeAsset(asset, audioOnly);
    else if (e.dataTransfer.files.length) void importDropped([...e.dataTransfer.files], audioOnly);
  }

  const zoom = (f: number) => {
    const s = get();
    const mid = (s.scrollX + width / 2) / s.pxPerSec;
    const next = Math.min(4000, Math.max(1, s.pxPerSec * f));
    set({ pxPerSec: next, scrollX: Math.max(0, mid * next - width / 2) });
  };
  const range = { start: p.loop.start, end: p.loop.end };
  const rangeBars = (p.loop.end - p.loop.start) / barSeconds(p);
  const thumb = maxScrollX > 0 ? Math.max(0.05, width / (maxScrollX + width)) : 1;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
      <div className="flex h-8 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-bg2 px-2 whitespace-nowrap">
        <button className="btn" data-testid="add-track" title="New audio track" onClick={addAudioTrack}><Plus size={13} />Audio</button>
        <button className="btn" data-testid="add-drums" title="New drum machine track" onClick={addDrumTrack}><Plus size={13} />Drums</button>
        <select className="field w-20" data-testid="add-synth" aria-label="New synth track" value="" onChange={(e) => e.target.value && addSynthTrack(e.target.value)}>
          <option value="">+ Synth</option>
          {SYNTH_PRESETS.map((s) => <option key={s.preset}>{s.preset}</option>)}
        </select>
        <label className="ml-2 flex items-center gap-1"><span className="label">Snap</span>
          <select className="field" data-testid="grid" value={grid} title="Grid (hold ⌥ while dragging for free movement)" onChange={(e) => set({ grid: e.target.value as Grid })}>
            {GRIDS.map((g) => <option key={g} value={g}>{g === 'off' ? 'Free' : g === '1' ? '1 bar' : g}</option>)}
          </select>
        </label>
        <button className="btn ml-2" data-testid="split" title="Split at playhead (⌘E)" onClick={splitAtPlayhead}><Scissors size={13} />Split</button>
        <span className="label ml-3" title="The range is the loop brace at the top of the ruler: drag there to set it">Range {rangeBars.toFixed(rangeBars % 1 ? 2 : 0)} bars</span>
        <button className="btn" data-testid="duplicate-range" title="Repeat the range right after itself, pushing later material back" onClick={() => run({ type: 'DuplicateSection', ...range })}><CopyPlus size={13} />Duplicate</button>
        <button className="btn" data-testid="delete-range" title="Remove the range and close the gap" onClick={() => run({ type: 'DeleteTime', ...range })}><Trash2 size={13} />Cut out</button>
        <button className="btn" data-testid="insert-range" title="Insert silence the length of the range at its start" onClick={() => run({ type: 'InsertTime', start: range.start, length: range.end - range.start })}><ArrowRightFromLine size={13} />Insert</button>
        <button className="btn" title="Add marker at playhead" onClick={() => addMarker()}><Flag size={13} />Marker</button>
        <div className="flex-1" />
        <label className="flex items-center gap-1 text-dim"><input type="checkbox" checked={follow} onChange={(e) => set({ follow: e.target.checked })} />Follow</label>
        <button className="btn" title="Zoom out (⌘ + scroll)" onClick={() => zoom(1 / 1.6)}><ZoomOut size={13} /></button>
        <button className="btn" title="Zoom in (⌘ + scroll)" onClick={() => zoom(1.6)}><ZoomIn size={13} /></button>
        <button className="btn" data-testid="zoom-fit" title="Fit the arrangement" onClick={() => set({ pxPerSec: Math.max(1, width / Math.max(8, projectEnd(p) * 1.05)), scrollX: 0 })}>Fit</button>
        <label className="flex items-center gap-1" title="Track height"><span className="label">H</span>
          <input type="range" className="w-16" min={48} max={200} value={p.tracks[0]?.height ?? 84} onChange={(e) => run(p.tracks.map((t) => ({ type: 'SetTrack' as const, trackId: t.id, patch: { height: Number(e.target.value) } })), 'heights')} />
        </label>
      </div>
      <div ref={box} className="relative flex min-h-0 flex-1 overflow-hidden" data-testid="timeline">
        <div className="shrink-0 overflow-hidden border-r border-line" style={{ width: HEADER }}>
          <div className="relative z-10 flex items-end border-b border-line bg-bg2 px-2 pb-1" style={{ height: RULER }}><span className="label">Bars</span></div>
          <div style={{ transform: `translateY(${-scrollY}px)` }}>{view.tracks.map((t) => (p.tracks.some((x) => x.id === t.id) ? <TrackHeader key={t.id} id={t.id} /> : null))}</div>
        </div>
        <div className="relative min-w-0 flex-1">
          <canvas ref={ruler} data-testid="ruler" className="block bg-bg2" onPointerDown={rulerDown} onContextMenu={(e) => e.preventDefault()} onDoubleClick={(e) => addMarker(snap((e.clientX - ruler.current!.getBoundingClientRect().left + scrollX) / pxPerSec))} />
          <canvas ref={lanes} data-testid="lanes" className="block touch-none" onPointerDown={down}
            onDoubleClick={(e) => {
              const { x, y, t } = local(e);
              const h = hit(x, y);
              if (h) return openClipEditor(h.clip.id);
              const lane = laneAt(p, y);
              const bar = barSeconds(p);
              if (lane >= 0) newPatternClip(p.tracks[lane].id, Math.floor(t / bar) * bar);
            }} onPointerMove={move} onPointerUp={up} onPointerCancel={() => update(null)} onContextMenu={clipMenu}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }} onDrop={drop} />
          <div ref={head} data-testid="playhead" className="pointer-events-none absolute top-0 bottom-0 left-0 w-px bg-ink" />
        </div>
      </div>
      <div className="relative h-2.5 shrink-0 border-t border-line bg-bg2" style={{ marginLeft: HEADER }}
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const to = (cx: number) => set({ follow: false, scrollX: Math.max(0, Math.min(maxScrollX, ((cx - r.left) / r.width - thumb / 2) * (maxScrollX + width))) });
          to(e.clientX);
          const mv = (ev: PointerEvent) => to(ev.clientX);
          const end = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', end); };
          addEventListener('pointermove', mv);
          addEventListener('pointerup', end);
        }}>
        <div className="absolute top-0.5 bottom-0.5 rounded bg-line" style={{ left: `${(scrollX / (maxScrollX + width)) * 100}%`, width: `${thumb * 100}%` }} />
      </div>
    </section>
  );
}
