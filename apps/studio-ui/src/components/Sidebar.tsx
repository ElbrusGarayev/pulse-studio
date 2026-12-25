import { useEffect, useState } from 'react';
import { FilePlus2, FolderOpen, Import, Play } from 'lucide-react';
import { formatClock } from '../../../../packages/project-model/src/index.ts';
import type { Recent } from '../../../desktop/src/ipc-types.ts';
import type { Snapshot } from '../../../desktop/src/storage.ts';
import { createSnapshot, importDialog, missing, newFromTemplate, newProject, openProject, openRecent, previewAsset, restoreSnapshot } from '../controller.ts';
import { TEMPLATES } from '../../../../packages/sequencer/src/index.ts';
import { Library } from './Library.tsx';
import { Patterns } from './Patterns.tsx';
import { useProject, useStore } from '../store.ts';

export const ASSET_DRAG = 'application/x-pulse-asset';

export function Sidebar() {
  const [tab, setTab] = useState<'audio' | 'library' | 'patterns' | 'projects' | 'history'>('audio');
  const [query, setQuery] = useState('');
  const [recents, setRecents] = useState<Recent[]>([]);
  const [snaps, setSnaps] = useState<Snapshot[]>([]);
  const p = useProject();
  const location = useStore((s) => s.location);
  const saved = useStore((s) => s.saved);
  const version = useStore((s) => s.assetsVersion);
  useEffect(() => {
    if (tab === 'projects') void window.pulse.recents().then(setRecents);
    if (tab === 'history' && location) void window.pulse.listSnapshots().then(setSnaps);
  }, [tab, location, saved, version]);
  const assets = p.assets.filter((a) => a.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-bg2">
      <div className="flex border-b border-line">
        {(['audio', 'library', 'patterns', 'projects', 'history'] as const).map((t) => (
          <button key={t} className={`flex-1 py-1.5 capitalize ${tab === t ? 'border-b-2 border-accent text-ink' : 'text-dim'}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {tab === 'audio' && (
          <>
            <button className="btn mb-2 w-full" data-testid="import" onClick={() => void importDialog()}><Import size={13} />Import audio…</button>
            <input className="field mb-2 w-full" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
            {!p.assets.length && <p className="text-dim">Import WAV, MP3, FLAC, AIFF, M4A, AAC or OGG, or drop files onto the timeline. Originals are copied, never changed.</p>}
            {assets.map((a) => (
              <div key={a.id} draggable onDragStart={(e) => { e.dataTransfer.setData(ASSET_DRAG, a.id); e.dataTransfer.effectAllowed = 'copy'; }} className="group flex cursor-grab items-center gap-1 rounded px-1 py-1 hover:bg-panel">
                <button className="btn" title="Preview (click again to stop)" onClick={() => previewAsset(a.id)}><Play size={11} /></button>
                <span className={`min-w-0 flex-1 truncate ${missing.has(a.id) ? 'text-err' : ''}`} title={a.name}>{a.name}</span>
                <span className="num text-[10px] text-dim">{formatClock(a.duration).slice(0, -4)}</span>
              </div>
            ))}
          </>
        )}
        {tab === 'library' && <Library />}
        {tab === 'patterns' && <Patterns />}
        {tab === 'projects' && (
          <>
            <div className="mb-2 flex gap-1">
              <button className="btn flex-1" onClick={() => void newProject()}><FilePlus2 size={13} />New</button>
              <button className="btn flex-1" onClick={() => void openProject()}><FolderOpen size={13} />Open…</button>
            </div>
            <div className="label mb-1">New from template</div>
            {TEMPLATES.map((t) => (
              <button key={t.id} data-testid={`template-${t.id}`} className="mb-1 block w-full rounded border border-line px-1.5 py-1 text-left hover:border-accent" onClick={() => void newFromTemplate(t.id)}>
                <div className="font-medium">{t.name}</div>
                <div className="text-[10px] text-dim">{t.description}</div>
              </button>
            ))}
            <div className="label mt-3 mb-1">Recent</div>
            {!recents.length && <p className="text-dim">Saved projects appear here.</p>}
            {recents.map((r) => (
              <button key={r.dir} className="block w-full truncate rounded px-1 py-1 text-left hover:bg-panel" title={r.dir} onClick={() => void openRecent(r.dir)}>{r.name}</button>
            ))}
          </>
        )}
        {tab === 'history' && (
          <>
            <button className="btn mb-2 w-full" onClick={() => void createSnapshot()}>Create snapshot</button>
            {!snaps.length && <p className="text-dim">Snapshots, plus a backup made before each save.</p>}
            {snaps.map((s) => (
              <button key={s.id} className="block w-full rounded px-1 py-1 text-left hover:bg-panel" title="Restore (undoable)" onClick={() => void restoreSnapshot(s.id)}>
                <div className={`truncate ${s.auto ? 'text-dim' : ''}`}>{s.label}</div>
                <div className="num text-[10px] text-dim">{new Date(s.at).toLocaleString()}</div>
              </button>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}
