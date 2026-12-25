import { useEffect, useRef, useState } from 'react';
import { onFrame, engine } from '../controller.ts';

/** Text/number input that commits on Enter or blur, so one edit is one undo step. */
export function Commit({ value, onCommit, className = '', ...rest }: { value: string | number; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value'>) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      {...rest}
      className={`field ${className}`}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft !== null && draft !== String(value)) onCommit(draft); setDraft(null); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setDraft(null); e.currentTarget.value = String(value); e.currentTarget.blur(); }
      }}
    />
  );
}

export const formatDb = (db: number) => (db <= -90 ? '-∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`);
export const formatPan = (p: number) => (Math.abs(p) < 0.005 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 100)}`);

/** Peak bar with RMS overlay and a latching clip light (click to reset). */
export function Meter({ id, width = 10, height = 100, horizontal = false }: { id: string; width?: number; height?: number; horizontal?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const clipped = useRef(false);
  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    const held = [0, 0];
    const norm = (v: number) => Math.max(0, Math.min(1, (20 * Math.log10(v || 1e-6) + 60) / 60));
    return onFrame(() => {
      if (!engine) return;
      const m = engine.meter(id);
      const w = canvas.width, h = canvas.height;
      g.fillStyle = '#101216';
      g.fillRect(0, 0, w, h);
      m.forEach(({ peak, rms }, c) => {
        if (peak >= 1) clipped.current = true;
        held[c] = Math.max(norm(peak), held[c] - 0.02);
        const lane = (horizontal ? h : w) / 2;
        const draw = (v: number, color: string) => {
          g.fillStyle = color;
          if (horizontal) g.fillRect(0, c * lane, v * w, lane - 1);
          else g.fillRect(c * lane, h - v * h, lane - 1, v * h);
        };
        draw(held[c], '#4d7a45');
        draw(norm(rms), '#a5ec83');
      });
      if (clipped.current) {
        g.fillStyle = '#e05d68';
        horizontal ? g.fillRect(w - 5, 0, 5, h) : g.fillRect(0, 0, w, 5);
      }
      canvas.dataset.peak = String(Math.max(m[0].peak, m[1].peak));
    });
  }, [id, horizontal]);
  return <canvas ref={ref} width={width} height={height} data-meter={id} title="Peak / RMS. Red = clipping; click to reset." onClick={() => (clipped.current = false)} />;
}

export function ContextMenu({ x, y, items, close }: { x: number; y: number; items: { label: string; run: () => void; disabled?: boolean }[]; close: () => void }) {
  return (
    <div className="fixed inset-0 z-40" onPointerDown={close} onContextMenu={(e) => { e.preventDefault(); close(); }}>
      <div className="absolute min-w-44 rounded border border-line bg-panel py-1 shadow-xl" style={{ left: Math.min(x, innerWidth - 190), top: Math.min(y, innerHeight - items.length * 26 - 12) }} onPointerDown={(e) => e.stopPropagation()}>
        {items.map((i) => (
          <button key={i.label} disabled={i.disabled} className="block w-full px-3 py-1 text-left hover:bg-line disabled:opacity-40" onClick={() => { close(); i.run(); }}>{i.label}</button>
        ))}
      </div>
    </div>
  );
}

/** Labelled horizontal slider with its value; `log` suits frequencies and times. */
export function Slider({ label, value, min, max, step, onChange, unit = '', log = false, format }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit?: string; log?: boolean; format?: (v: number) => string;
}) {
  const useLog = log && min > 0;
  const to = (v: number) => (useLog ? Math.log(v / min) / Math.log(max / min) : v);
  const from = (x: number) => (useLog ? Number((min * (max / min) ** x).toPrecision(3)) : x);
  const shown = format ? format(value) : `${Math.abs(value) >= 100 ? Math.round(value) : Number(value.toFixed(step < 0.01 ? 3 : 2))}${unit ? ` ${unit}` : ''}`;
  return (
    <label className="flex items-center gap-1.5">
      <span className="w-16 shrink-0 truncate text-[10px] text-dim" title={label}>{label}</span>
      <input type="range" aria-label={label} className="min-w-0 flex-1" min={useLog ? 0 : min} max={useLog ? 1 : max} step={useLog ? 0.001 : step} value={to(value)} onChange={(e) => onChange(from(Number(e.target.value)))} />
      <span className="num w-14 shrink-0 text-right text-[10px]">{shown}</span>
    </label>
  );
}
