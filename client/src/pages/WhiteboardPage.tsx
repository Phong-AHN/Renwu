import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as Y from 'yjs';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckSquare,
  Circle,
  Copy,
  Diamond,
  Hand,
  Maximize,
  Minus,
  MousePointer2,
  PenLine,
  Plus,
  Redo2,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import { api, errorMessage, queryClient } from '../lib/api';
import { CollabProvider } from '../lib/collab';
import { taskActions, useMe } from '../lib/hooks';
import { cn, isDone } from '../lib/utils';
import { useUI } from '../store/ui';
import { Popover, Tooltip } from '../components/ui/Popover';
import { ListPicker } from '../components/task/pickers';
import { EmptyState, PageLoader } from '../components/ui/misc';
import { confirmDialog } from '../components/ui/Modal';

/* ----------------------------- Model ----------------------------- */

type Tool = 'select' | 'hand' | 'sticky' | 'rect' | 'ellipse' | 'diamond' | 'text' | 'arrow' | 'pen';
interface El {
  id: string;
  type: 'sticky' | 'rect' | 'ellipse' | 'diamond' | 'text' | 'arrow' | 'pen';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  text?: string;
  z: number;
  /** pen: flat [x0,y0,x1,y1…] relative to (x,y) */
  points?: number[];
  /** arrow end points (absolute) and optional attachments to other elements */
  x2?: number;
  y2?: number;
  from?: string | null;
  to?: string | null;
  taskId?: string;
}

const STICKY_COLORS = ['#FFF3A3', '#FFD6A5', '#FFC6D9', '#CDEBFF', '#C9F2D6', '#E4D7FF'];
const INK = ['#1F1C2C', '#7B68EE', '#0AB4FF', '#00B884', '#F8AE00', '#E16B16', '#E44C4C', '#FF5C93'];
const LOCAL = { local: true };
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function center(e: El) {
  return { x: e.x + e.w / 2, y: e.y + e.h / 2 };
}
/** Point where the segment from the element center towards (tx,ty) leaves its bounding box. */
function edgePoint(e: El, tx: number, ty: number) {
  const c = center(e);
  const dx = tx - c.x;
  const dy = ty - c.y;
  if (!dx && !dy) return c;
  const sx = e.w / 2 / Math.abs(dx || 1e-9);
  const sy = e.h / 2 / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/* ----------------------------- Page ----------------------------- */

export default function WhiteboardPage() {
  const { id } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const { data: board, isError } = useQuery({ queryKey: ['whiteboard', id], queryFn: () => api.get<{ id: string; name: string }>(`/whiteboards/${id}`), enabled: !!id, retry: false });
  const [gen, setGen] = useState(0);
  const [provider, setProvider] = useState<CollabProvider | null>(null);
  const [elements, setElements] = useState<El[]>([]);
  const [peers, setPeers] = useState<ReturnType<CollabProvider['peers']>>([]);
  const [status, setStatus] = useState<'connecting' | 'online' | 'offline'>('connecting');
  const undo = useRef<Y.UndoManager | null>(null);

  useEffect(() => {
    if (!id) return;
    const p = new CollabProvider('whiteboard', id);
    const map = p.doc.getMap<El>('elements');
    const sync = () => setElements([...map.values()].sort((a, b) => a.z - b.z));
    map.observe(sync);
    p.awareness.setLocalStateField('user', { name: me.name, color: me.color, id: me.id });
    const onPeers = () => setTimeout(() => setPeers(p.peers().filter((x) => x.clientId !== p.doc.clientID)), 0);
    p.awareness.on('change', onPeers);
    p.onStatus = setStatus;
    p.onSynced = () => {
      sync();
      undo.current = new Y.UndoManager(map, { trackedOrigins: new Set([LOCAL]) });
      setProvider(p);
    };
    // The board was deleted (or its state dropped) on the server: re-check it and reconnect.
    p.onReset = () => {
      queryClient.invalidateQueries({ queryKey: ['whiteboard', id] });
      setTimeout(() => setGen((g) => g + 1), 0);
    };
    return () => {
      map.unobserve(sync);
      p.awareness.off('change', onPeers);
      undo.current?.destroy();
      undo.current = null;
      setProvider(null);
      setTimeout(() => p.destroy(), 0);
    };
  }, [id, gen]); // eslint-disable-line react-hooks/exhaustive-deps

  const rename = async (name: string) => {
    if (!name.trim() || name === board?.name) return;
    await api.patch(`/whiteboards/${id}`, { name: name.trim() }).catch((e) => toast.error(errorMessage(e)));
    queryClient.invalidateQueries({ queryKey: ['whiteboard', id] });
    queryClient.invalidateQueries({ queryKey: ['whiteboards'] });
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete “${board?.name}”?`, message: 'The whiteboard is deleted for everyone.', confirmText: 'Delete', danger: true }))) return;
    await api.del(`/whiteboards/${id}`);
    queryClient.invalidateQueries({ queryKey: ['whiteboards'] });
    navigate('/whiteboards');
  };

  if (isError)
    return (
      <EmptyState
        title="This whiteboard isn't available"
        description="It was deleted, or you don't have access to it."
        action={
          <button className="btn btn-primary" onClick={() => navigate('/whiteboards')}>
            All whiteboards
          </button>
        }
      />
    );
  if (!board) return <PageLoader />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <button className="icon-btn" onClick={() => navigate('/whiteboards')} title="All whiteboards">
          <ArrowLeft size={16} />
        </button>
        <input key={board.name} defaultValue={board.name} onBlur={(e) => rename(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none" />
        <span className={cn('flex items-center gap-1.5 text-xs', status === 'online' ? 'text-[#00B884]' : 'text-fg-faint')}>
          <span className={cn('h-1.5 w-1.5 rounded-full', status === 'online' ? 'bg-[#00B884]' : 'bg-fg-faint')} /> {status === 'online' ? 'Live' : status === 'offline' ? 'Offline' : 'Connecting…'}
        </span>
        <div className="flex -space-x-1.5">
          {peers.slice(0, 6).map((p) => (
            <span key={p.clientId} title={p.name} className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-app text-[10px] font-bold text-white" style={{ background: p.color ?? '#7B68EE' }}>
              {(p.name ?? '?').slice(0, 1).toUpperCase()}
            </span>
          ))}
        </div>
        <button className="icon-btn" title="Delete whiteboard" onClick={remove}>
          <Trash2 size={15} />
        </button>
      </div>
      {provider && undo.current ? <Board key={gen} provider={provider} elements={elements} peers={peers} undo={undo.current} /> : <PageLoader />}
    </div>
  );
}

/* ----------------------------- Canvas ----------------------------- */

function Board({ provider, elements, peers, undo }: { provider: CollabProvider; elements: El[]; peers: ReturnType<CollabProvider['peers']>; undo: Y.UndoManager }) {
  const map = useMemo(() => provider.doc.getMap<El>('elements'), [provider]);
  const openTask = useUI((s) => s.openTask);
  const [tool, setTool] = useState<Tool>('select');
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [draft, setDraft] = useState<El | null>(null); // arrow / pen being drawn
  const [space, setSpace] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ kind: 'move' | 'pan' | 'resize' | 'marquee' | 'draw'; sx: number; sy: number; vx: number; vy: number; start: Record<string, El>; id?: string } | null>(null);
  const byId = useMemo(() => new Map(elements.map((e) => [e.id, e])), [elements]);
  const { data: tasks } = useQuery({
    queryKey: ['wb-tasks', elements.map((e) => e.taskId).filter(Boolean).join(',')],
    queryFn: async () => {
      const ids = [...new Set(elements.map((e) => e.taskId).filter(Boolean) as string[])];
      const out: Record<string, { name: string; status: { color: string; type: string } }> = {};
      for (const tid of ids) {
        const t = await api.get<{ name: string; status: { color: string; type: string } }>(`/tasks/${tid}`).catch(() => null);
        if (t) out[tid] = t;
      }
      return out;
    },
  });

  const toWorld = useCallback(
    (cx: number, cy: number) => {
      const r = svg.current!.getBoundingClientRect();
      return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
    },
    [view],
  );
  const write = (fn: () => void) => provider.doc.transact(fn, LOCAL);
  const put = (e: El) => write(() => map.set(e.id, e));
  const patchEl = (id: string, p: Partial<El>) => {
    const cur = map.get(id);
    if (cur) put({ ...cur, ...p });
  };
  const topZ = () => elements.reduce((m, e) => Math.max(m, e.z), 0) + 1;

  // Keyboard: delete, duplicate, undo/redo, tool shortcuts, space-pan.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ['INPUT', 'TEXTAREA'].includes(t.tagName)) return;
      if (e.code === 'Space') {
        setSpace(e.type === 'keydown');
        e.preventDefault();
        return;
      }
      if (e.type !== 'keydown') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) undo.redo();
        else undo.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        undo.redo();
      } else if (mod && e.key.toLowerCase() === 'd' && selected.length) {
        e.preventDefault();
        duplicate();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length) {
        write(() => selected.forEach((id) => map.delete(id)));
        setSelected([]);
      } else if (e.key === 'Escape') {
        setSelected([]);
        setTool('select');
      } else if (!mod) {
        const k: Record<string, Tool> = { v: 'select', h: 'hand', s: 'sticky', r: 'rect', o: 'ellipse', d: 'diamond', t: 'text', a: 'arrow', p: 'pen' };
        if (k[e.key.toLowerCase()]) setTool(k[e.key.toLowerCase()]);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }); // re-bind each render: uses current selection

  const duplicate = () => {
    const ids: string[] = [];
    write(() => {
      let z = topZ();
      for (const id of selected) {
        const e = map.get(id);
        if (!e) continue;
        const n = { ...e, id: uid(), x: e.x + 24, y: e.y + 24, z: z++, taskId: undefined, ...(e.type === 'arrow' ? { x2: (e.x2 ?? 0) + 24, y2: (e.y2 ?? 0) + 24, from: null, to: null } : {}) };
        map.set(n.id, n);
        ids.push(n.id);
      }
    });
    setSelected(ids);
  };

  const elementAt = (wx: number, wy: number, except?: string) =>
    [...elements].reverse().find((e) => e.id !== except && e.type !== 'arrow' && e.type !== 'pen' && wx >= e.x && wx <= e.x + e.w && wy >= e.y && wy <= e.y + e.h);

  /* --- pointer handling --- */
  const onDown = (ev: React.PointerEvent, el?: El) => {
    if (editing) return;
    // Keep focus where we put it (a new sticky's text box) and let shortcuts work after renaming.
    ev.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    (ev.target as Element).setPointerCapture?.(ev.pointerId);
    const w = toWorld(ev.clientX, ev.clientY);
    const panning = tool === 'hand' || space || ev.button === 1;
    if (panning) {
      drag.current = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y, start: {} };
      return;
    }
    if (tool === 'select') {
      if (el) {
        const sel = ev.shiftKey ? (selected.includes(el.id) ? selected.filter((x) => x !== el.id) : [...selected, el.id]) : selected.includes(el.id) ? selected : [el.id];
        setSelected(sel);
        drag.current = { kind: 'move', sx: w.x, sy: w.y, vx: 0, vy: 0, start: Object.fromEntries(sel.map((id) => [id, map.get(id)!]).filter(([, e]) => e)) };
      } else {
        if (!ev.shiftKey) setSelected([]);
        drag.current = { kind: 'marquee', sx: w.x, sy: w.y, vx: 0, vy: 0, start: {} };
        setMarquee({ x: w.x, y: w.y, w: 0, h: 0 });
      }
      return;
    }
    if (tool === 'arrow' || tool === 'pen') {
      const from = tool === 'arrow' ? elementAt(w.x, w.y)?.id ?? null : null;
      const d: El = { id: uid(), type: tool, x: w.x, y: w.y, w: 0, h: 0, color: '#1F1C2C', z: topZ(), ...(tool === 'arrow' ? { x2: w.x, y2: w.y, from } : { points: [0, 0] }) };
      setDraft(d);
      drag.current = { kind: 'draw', sx: w.x, sy: w.y, vx: 0, vy: 0, start: {} };
      return;
    }
    // Shapes, stickies and text: click to place.
    const size = tool === 'sticky' ? { w: 180, h: 160 } : tool === 'text' ? { w: 220, h: 40 } : { w: 160, h: 100 };
    const e: El = {
      id: uid(),
      type: tool,
      x: w.x - size.w / 2,
      y: w.y - size.h / 2,
      ...size,
      color: tool === 'sticky' ? STICKY_COLORS[0] : tool === 'text' ? '#1F1C2C' : '#7B68EE',
      text: '',
      z: topZ(),
    };
    put(e);
    setSelected([e.id]);
    setEditing(e.id);
    setTool('select');
  };

  const rafPending = useRef(false);
  const onMove = (ev: React.PointerEvent) => {
    const w = toWorld(ev.clientX, ev.clientY);
    // Share my cursor (throttled to animation frames).
    if (!rafPending.current) {
      rafPending.current = true;
      requestAnimationFrame(() => {
        rafPending.current = false;
        provider.awareness.setLocalStateField('cursor', { x: w.x, y: w.y });
      });
    }
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'pan') return setView((v) => ({ ...v, x: d.vx + ev.clientX - d.sx, y: d.vy + ev.clientY - d.sy }));
    if (d.kind === 'marquee') {
      const r = { x: Math.min(d.sx, w.x), y: Math.min(d.sy, w.y), w: Math.abs(w.x - d.sx), h: Math.abs(w.y - d.sy) };
      setMarquee(r);
      setSelected(elements.filter((e) => e.x >= r.x && e.y >= r.y && e.x + e.w <= r.x + r.w && e.y + e.h <= r.y + r.h).map((e) => e.id));
      return;
    }
    if (d.kind === 'move') {
      const dx = w.x - d.sx;
      const dy = w.y - d.sy;
      write(() => {
        for (const [id, s] of Object.entries(d.start)) {
          map.set(id, { ...map.get(id)!, x: s.x + dx, y: s.y + dy, ...(s.type === 'arrow' ? { x2: (s.x2 ?? 0) + dx, y2: (s.y2 ?? 0) + dy } : {}) });
        }
      });
      return;
    }
    if (d.kind === 'resize' && d.id) {
      const s = d.start[d.id];
      patchEl(d.id, { w: Math.max(40, s.w + (w.x - d.sx)), h: Math.max(30, s.h + (w.y - d.sy)) });
      return;
    }
    if (d.kind === 'draw' && draft) {
      if (draft.type === 'arrow') setDraft({ ...draft, x2: w.x, y2: w.y });
      else setDraft({ ...draft, points: [...(draft.points ?? []), w.x - draft.x, w.y - draft.y] });
    }
  };

  const onUp = (ev: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setMarquee(null);
    if (d?.kind === 'draw' && draft) {
      const w = toWorld(ev.clientX, ev.clientY);
      if (draft.type === 'arrow') {
        const to = elementAt(w.x, w.y, draft.from ?? undefined)?.id ?? null;
        if (Math.hypot((draft.x2 ?? 0) - draft.x, (draft.y2 ?? 0) - draft.y) > 8) put({ ...draft, to });
      } else if ((draft.points?.length ?? 0) > 4) {
        const pts = draft.points!;
        const xs = pts.filter((_, i) => i % 2 === 0);
        const ys = pts.filter((_, i) => i % 2 === 1);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        put({ ...draft, x: draft.x + minX, y: draft.y + minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY, points: pts.map((v, i) => Math.round((v - (i % 2 === 0 ? minX : minY)) * 10) / 10) });
      }
      setDraft(null);
    }
  };

  const onWheel = (ev: React.WheelEvent) => {
    if (ev.ctrlKey || ev.metaKey) {
      const r = svg.current!.getBoundingClientRect();
      const mx = ev.clientX - r.left;
      const my = ev.clientY - r.top;
      setView((v) => {
        const k = Math.min(4, Math.max(0.15, v.k * (ev.deltaY < 0 ? 1.1 : 1 / 1.1)));
        return { k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k };
      });
    } else setView((v) => ({ ...v, x: v.x - ev.deltaX, y: v.y - ev.deltaY }));
  };
  // Block the browser's page zoom on ctrl+wheel inside the canvas.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const stop = (e: WheelEvent) => (e.ctrlKey || e.metaKey) && e.preventDefault();
    el.addEventListener('wheel', stop, { passive: false });
    return () => el.removeEventListener('wheel', stop);
  }, []);

  const zoomBy = (f: number) => {
    const r = svg.current!.getBoundingClientRect();
    const mx = r.width / 2;
    const my = r.height / 2;
    setView((v) => {
      const k = Math.min(4, Math.max(0.15, v.k * f));
      return { k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k };
    });
  };
  const fit = () => {
    if (!elements.length) return setView({ x: 0, y: 0, k: 1 });
    const r = svg.current!.getBoundingClientRect();
    const minX = Math.min(...elements.map((e) => Math.min(e.x, e.x2 ?? e.x)));
    const minY = Math.min(...elements.map((e) => Math.min(e.y, e.y2 ?? e.y)));
    const maxX = Math.max(...elements.map((e) => Math.max(e.x + e.w, e.x2 ?? e.x)));
    const maxY = Math.max(...elements.map((e) => Math.max(e.y + e.h, e.y2 ?? e.y)));
    const k = Math.min(2, Math.max(0.15, Math.min((r.width - 80) / (maxX - minX || 1), (r.height - 80) / (maxY - minY || 1))));
    setView({ k, x: (r.width - (maxX - minX) * k) / 2 - minX * k, y: (r.height - (maxY - minY) * k) / 2 - minY * k });
  };
  useEffect(() => {
    fit();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sel = selected.map((id) => byId.get(id)).filter(Boolean) as El[];
  const single = sel.length === 1 ? sel[0] : null;

  const arrowEnds = (e: El) => {
    let a = { x: e.x, y: e.y };
    let b = { x: e.x2 ?? e.x, y: e.y2 ?? e.y };
    const fa = e.from ? byId.get(e.from) : undefined;
    const fb = e.to ? byId.get(e.to) : undefined;
    if (fa) a = center(fa);
    if (fb) b = center(fb);
    if (fa) a = edgePoint(fa, b.x, b.y);
    if (fb) b = edgePoint(fb, a.x, a.y);
    return { a, b };
  };

  const convertToTask = async (e: El, listId: string) => {
    const name = (e.text ?? '').trim().split('\n')[0] || 'Task from whiteboard';
    const t = await taskActions.create({ listId, name, description: e.text && e.text.includes('\n') ? `<p>${e.text.split('\n').slice(1).join('<br>')}</p>` : undefined });
    if (t) {
      patchEl(e.id, { taskId: t.id });
      toast.success('Task created', { action: { label: 'Open', onClick: () => openTask(t.id) } });
    }
  };

  const cursor = tool === 'hand' || space ? 'grab' : tool === 'select' ? 'default' : 'crosshair';
  const tools: [Tool, React.ReactNode, string][] = [
    ['select', <MousePointer2 size={16} />, 'Select (V)'],
    ['hand', <Hand size={16} />, 'Pan (H or hold Space)'],
    ['sticky', <StickyNote size={16} />, 'Sticky note (S)'],
    ['rect', <Square size={16} />, 'Rectangle (R)'],
    ['ellipse', <Circle size={16} />, 'Ellipse (O)'],
    ['diamond', <Diamond size={16} />, 'Diamond (D)'],
    ['text', <Type size={16} />, 'Text (T)'],
    ['arrow', <ArrowUpRight size={16} />, 'Arrow — drag between shapes (A)'],
    ['pen', <PenLine size={16} />, 'Pen (P)'],
  ];

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-[radial-gradient(circle,var(--line)_1px,transparent_1px)] [background-size:24px_24px]">
      <svg
        ref={svg}
        className="h-full w-full touch-none select-none"
        style={{ cursor }}
        onPointerDown={(e) => onDown(e)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={() => provider.awareness.setLocalStateField('cursor', null)}
        onWheel={onWheel}
      >
        <defs>
          <marker id="wb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
          </marker>
        </defs>
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {elements.map((e) => {
            const isSel = selected.includes(e.id);
            const down = (ev: React.PointerEvent) => {
              ev.stopPropagation();
              onDown(ev, e);
            };
            const dbl = () => e.type !== 'arrow' && e.type !== 'pen' && setEditing(e.id);
            if (e.type === 'arrow') {
              const { a, b } = arrowEnds(e);
              return (
                <g key={e.id} data-el={e.type} onPointerDown={down}>
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={14} />
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={isSel ? '#7B68EE' : e.color} strokeWidth={2} markerEnd="url(#wb-arrow)" />
                </g>
              );
            }
            if (e.type === 'pen') {
              const d = (e.points ?? []).reduce((s, v, i) => s + (i % 2 === 0 ? `${i ? ' L' : 'M'}${(v + e.x).toFixed(1)}` : ` ${(v + e.y).toFixed(1)}`), '');
              return (
                <g key={e.id} data-el={e.type} onPointerDown={down}>
                  <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
                  <path d={d} fill="none" stroke={e.color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" opacity={isSel ? 0.6 : 1} />
                </g>
              );
            }
            const task = e.taskId ? tasks?.[e.taskId] : undefined;
            return (
              <g key={e.id} data-el={e.type} onPointerDown={down} onDoubleClick={dbl}>
                {e.type === 'sticky' && <rect x={e.x} y={e.y} width={e.w} height={e.h} rx={4} fill={e.color} style={{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.15))' }} />}
                {e.type === 'rect' && <rect x={e.x} y={e.y} width={e.w} height={e.h} rx={8} fill={`${e.color}22`} stroke={e.color} strokeWidth={2} />}
                {e.type === 'ellipse' && <ellipse cx={e.x + e.w / 2} cy={e.y + e.h / 2} rx={e.w / 2} ry={e.h / 2} fill={`${e.color}22`} stroke={e.color} strokeWidth={2} />}
                {e.type === 'diamond' && (
                  <polygon points={`${e.x + e.w / 2},${e.y} ${e.x + e.w},${e.y + e.h / 2} ${e.x + e.w / 2},${e.y + e.h} ${e.x},${e.y + e.h / 2}`} fill={`${e.color}22`} stroke={e.color} strokeWidth={2} />
                )}
                {e.type === 'text' && <rect x={e.x} y={e.y} width={e.w} height={e.h} fill="transparent" />}
                <foreignObject x={e.x} y={e.y} width={e.w} height={e.h} style={{ pointerEvents: editing === e.id ? 'auto' : 'none' }}>
                  {editing === e.id ? (
                    <textarea
                      autoFocus
                      defaultValue={e.text}
                      onBlur={(x) => (patchEl(e.id, { text: x.target.value }), setEditing(null))}
                      onKeyDown={(x) => x.key === 'Escape' && (x.target as HTMLTextAreaElement).blur()}
                      onPointerDown={(x) => x.stopPropagation()}
                      className={cn('h-full w-full resize-none bg-transparent p-3 outline-none', e.type === 'text' ? 'text-[18px] font-semibold' : 'text-center text-[14px]')}
                      style={{ color: e.type === 'text' ? e.color : '#1F1C2C' }}
                      placeholder="Type…"
                    />
                  ) : (
                    <div
                      className={cn('flex h-full w-full overflow-hidden p-3 break-words whitespace-pre-wrap', e.type === 'text' ? 'items-start text-[18px] font-semibold' : 'items-center justify-center text-center text-[14px]', e.type === 'sticky' && 'items-start justify-start text-left')}
                      style={{ color: e.type === 'text' ? e.color : '#1F1C2C' }}
                    >
                      {e.text || (e.type === 'text' ? 'Text' : '')}
                    </div>
                  )}
                </foreignObject>
                {e.taskId && (
                  <foreignObject x={e.x + 6} y={e.y + e.h - 28} width={e.w - 12} height={24}>
                    <button
                      onPointerDown={(x) => x.stopPropagation()}
                      onClick={() => openTask(e.taskId!)}
                      className="flex h-[22px] max-w-full items-center gap-1 rounded-md bg-white/85 px-1.5 text-[11px] font-medium text-[#1F1C2C] shadow-sm hover:bg-white"
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: task?.status.color ?? '#87909E' }} />
                      <span className={cn('truncate', task && isDone(task.status.type) && 'line-through')}>{task?.name ?? 'Task'}</span>
                    </button>
                  </foreignObject>
                )}
                {isSel && <rect x={e.x - 4} y={e.y - 4} width={e.w + 8} height={e.h + 8} rx={6} fill="none" stroke="#7B68EE" strokeWidth={1.5 / view.k} strokeDasharray={`${4 / view.k} ${3 / view.k}`} />}
                {isSel && single?.id === e.id && (
                  <rect
                    x={e.x + e.w - 5 / view.k}
                    y={e.y + e.h - 5 / view.k}
                    width={10 / view.k}
                    height={10 / view.k}
                    fill="#fff"
                    stroke="#7B68EE"
                    strokeWidth={1.5 / view.k}
                    style={{ cursor: 'nwse-resize' }}
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      (ev.target as Element).setPointerCapture?.(ev.pointerId);
                      const w = toWorld(ev.clientX, ev.clientY);
                      drag.current = { kind: 'resize', sx: w.x, sy: w.y, vx: 0, vy: 0, start: { [e.id]: e }, id: e.id };
                    }}
                  />
                )}
              </g>
            );
          })}
          {draft?.type === 'arrow' && <line x1={draft.x} y1={draft.y} x2={draft.x2} y2={draft.y2} stroke="#7B68EE" strokeWidth={2} markerEnd="url(#wb-arrow)" />}
          {draft?.type === 'pen' && (
            <path d={(draft.points ?? []).reduce((s, v, i) => s + (i % 2 === 0 ? `${i ? ' L' : 'M'}${v + draft.x}` : ` ${v + draft.y}`), '')} fill="none" stroke="#1F1C2C" strokeWidth={2.5} strokeLinecap="round" />
          )}
          {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="#7B68EE14" stroke="#7B68EE" strokeWidth={1 / view.k} />}
          {peers
            .filter((p) => p.cursor)
            .map((p) => (
              <g key={p.clientId} data-cursor={p.name} transform={`translate(${p.cursor!.x},${p.cursor!.y}) scale(${1 / view.k})`} style={{ pointerEvents: 'none' }}>
                <path d="M0,0 L0,16 L4.5,12 L8,19 L10.5,18 L7,11 L13,11 z" fill={p.color ?? '#7B68EE'} stroke="#fff" strokeWidth={1} />
                <rect x={14} y={14} rx={4} width={(p.name ?? '').length * 6.6 + 12} height={18} fill={p.color ?? '#7B68EE'} />
                <text x={20} y={27} fontSize={11} fontWeight={600} fill="#fff">
                  {p.name}
                </text>
              </g>
            ))}
        </g>
      </svg>

      {/* Tools */}
      <div className="absolute top-1/2 left-3 flex -translate-y-1/2 flex-col gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-pop">
        {tools.map(([t, icon, label]) => (
          <Tooltip key={t} content={label} placement="right">
            <button onClick={() => setTool(t)} className={cn('flex h-9 w-9 items-center justify-center rounded-lg', tool === t ? 'bg-primary text-white' : 'text-fg-muted hover:bg-hover hover:text-fg')}>
              {icon}
            </button>
          </Tooltip>
        ))}
        <div className="my-0.5 h-px bg-line" />
        <Tooltip content="Undo (Ctrl+Z)" placement="right">
          <button onClick={() => undo.undo()} className="flex h-9 w-9 items-center justify-center rounded-lg text-fg-muted hover:bg-hover">
            <Undo2 size={16} />
          </button>
        </Tooltip>
        <Tooltip content="Redo (Ctrl+Shift+Z)" placement="right">
          <button onClick={() => undo.redo()} className="flex h-9 w-9 items-center justify-center rounded-lg text-fg-muted hover:bg-hover">
            <Redo2 size={16} />
          </button>
        </Tooltip>
      </div>

      {/* Selection toolbar */}
      {sel.length > 0 && !editing && (
        <div className="absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-pop">
          {(sel.every((e) => e.type === 'sticky') ? STICKY_COLORS : INK).map((c) => (
            <button key={c} onClick={() => write(() => sel.forEach((e) => map.set(e.id, { ...e, color: c })))} className="h-6 w-6 rounded-full border border-black/10" style={{ background: c }} />
          ))}
          <span className="mx-1 h-5 w-px bg-line" />
          {single?.type === 'sticky' && !single.taskId && (
            <Popover render={({ close }) => <ListPicker title="Create task in" onChange={(listId) => (close(), convertToTask(single, listId))} />}>
              <button className="btn btn-ghost btn-sm">
                <CheckSquare size={13} /> Convert to task
              </button>
            </Popover>
          )}
          <Tooltip content="Duplicate (Ctrl+D)">
            <button className="icon-btn h-8 w-8" onClick={duplicate}>
              <Copy size={14} />
            </button>
          </Tooltip>
          <Tooltip content="Bring to front">
            <button className="icon-btn h-8 w-8" onClick={() => write(() => sel.forEach((e, i) => map.set(e.id, { ...e, z: topZ() + i })))}>
              <Square size={14} className="fill-current" />
            </button>
          </Tooltip>
          <Tooltip content="Delete (Del)">
            <button className="icon-btn h-8 w-8" onClick={() => (write(() => sel.forEach((e) => map.delete(e.id))), setSelected([]))}>
              <Trash2 size={14} />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Zoom */}
      <div className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-pop">
        <button className="icon-btn h-8 w-8" onClick={() => zoomBy(1 / 1.2)}>
          <Minus size={14} />
        </button>
        <button className="w-12 text-center text-xs tabular-nums text-fg-muted" onClick={() => setView((v) => ({ ...v, k: 1 }))}>
          {Math.round(view.k * 100)}%
        </button>
        <button className="icon-btn h-8 w-8" onClick={() => zoomBy(1.2)}>
          <Plus size={14} />
        </button>
        <Tooltip content="Fit to content">
          <button className="icon-btn h-8 w-8" onClick={fit}>
            <Maximize size={14} />
          </button>
        </Tooltip>
      </div>
      {!elements.length && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="text-center text-[13px] text-fg-faint">
            Pick a tool on the left — sticky notes (S), shapes (R / O / D), text (T), arrows (A), pen (P).
            <br />
            Ctrl + scroll to zoom · Space + drag to pan · double-click to edit text
          </div>
        </div>
      )}
    </div>
  );
}
