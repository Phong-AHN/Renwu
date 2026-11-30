/*
 * Map view: tasks pinned by a Location custom field (OpenStreetMap tiles via Leaflet).
 * Pins are colored by status; tasks that only have address text can be located in bulk.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { toast } from 'sonner';
import { ExternalLink, Loader2, LocateFixed, Map as MapIcon, MapPin, Maximize, Plus, X } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { taskActions, useWorkspace } from '../../lib/hooks';
import type { CustomField, Location, Task, ViewConfig } from '../../lib/types';
import { cn, isDone, locationValue, type GeoValue } from '../../lib/utils';
import { useUI } from '../../store/ui';
import { Popover } from '../ui/Popover';
import { AvatarGroup } from '../ui/Avatar';
import { EmptyState } from '../ui/misc';
import { LocationEditor, geocode } from '../task/LocationEditor';

const TILES = import.meta.env.VITE_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const safeColor = (c: string | undefined) => (c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#87909E');
const LOCATE_MAX = 50;

type Pinned = { task: Task; geo: Required<GeoValue> };

export default function MapView({ loc, visible, config, setConfig }: { loc: Location; visible: Task[]; config: ViewConfig; setConfig: (p: Partial<ViewConfig>) => void }) {
  const wd = useWorkspace()!;
  const fields = wd.fieldsForLocation(loc).filter((f) => f.type === 'location');
  const field = fields.find((f) => f.id === config.mapFieldId) ?? fields[0];

  const createField = async () => {
    const spaceId = loc.type === 'space' ? loc.id : loc.type === 'folder' ? wd.folderMap.get(loc.id)?.spaceId : loc.type === 'list' ? wd.listMap.get(loc.id)?.spaceId : null;
    try {
      const f = await api.post<CustomField>('/custom-fields', { workspaceId: wd.ws.id, spaceId: spaceId ?? null, name: 'Location', type: 'location' });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      setConfig({ mapFieldId: f.id });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (!field)
    return (
      <EmptyState
        icon={<MapIcon />}
        title="Put your tasks on a map"
        description="The Map view pins tasks by a Location field. Add one, then search an address on each task."
        action={
          wd.role !== 'guest' ? (
            <button className="btn btn-primary" onClick={createField}>
              <Plus size={14} /> Add a Location field
            </button>
          ) : undefined
        }
      />
    );
  return <MapCanvas key={field.id} field={field} fields={fields} visible={visible} setConfig={setConfig} />;
}

function MapCanvas({ field, fields, visible, setConfig }: { field: CustomField; fields: CustomField[]; visible: Task[]; setConfig: (p: Partial<ViewConfig>) => void }) {
  const openTask = useUI((s) => s.openTask);
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef('');
  const [selected, setSelected] = useState<string | null>(null);
  const [locating, setLocating] = useState<{ done: number; total: number } | null>(null);

  const { pinned, unpinned, missing } = useMemo(() => {
    const pinned: Pinned[] = [];
    const unpinned: { task: Task; geo: GeoValue }[] = [];
    let missing = 0;
    for (const task of visible) {
      const geo = locationValue(task.fields[field.id]);
      if (!geo) missing++;
      else if (geo.lat !== undefined && geo.lng !== undefined) pinned.push({ task, geo: geo as Required<GeoValue> });
      else unpinned.push({ task, geo });
    }
    return { pinned, unpinned, missing };
  }, [visible, field.id]);
  const sel = pinned.find((p) => p.task.id === selected) ?? null;

  // Create the map once.
  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: true, worldCopyJump: true }).setView([16, 106], 5);
    m.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>');
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current!);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // Pins (rebuilt when tasks, colors or the selection change).
  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    for (const { task, geo } of pinned) {
      const active = task.id === selected;
      const icon = L.divIcon({
        className: 'renwu-pin',
        // Only a validated color goes into the HTML; the task name is set as a plain attribute.
        html: `<span class="renwu-pin-dot${active ? ' is-active' : ''}${isDone(task.status.type) ? ' is-done' : ''}" style="--pin:${safeColor(task.status.color)}"></span>`,
        iconSize: [28, 36],
        iconAnchor: [14, 34],
      });
      L.marker([geo.lat, geo.lng], { icon, title: task.name, riseOnHover: true, zIndexOffset: active ? 1000 : 0 })
        .on('click', () => setSelected(task.id))
        .addTo(g);
    }
  }, [pinned, selected]);

  const fit = (force = false) => {
    const m = map.current;
    if (!m || !pinned.length) return;
    const key = pinned.map((p) => `${p.task.id}@${p.geo.lat},${p.geo.lng}`).sort().join('|');
    if (!force && key === fitted.current) return;
    fitted.current = key;
    m.fitBounds(L.latLngBounds(pinned.map((p) => [p.geo.lat, p.geo.lng] as [number, number])), { padding: [48, 48], maxZoom: 15 });
  };
  // Re-frame when the set of pins changes (filters, new locations), not on every task edit.
  useEffect(() => {
    fit();
  }, [pinned]); // eslint-disable-line react-hooks/exhaustive-deps

  const focus = (p: Pinned) => {
    setSelected(p.task.id);
    map.current?.flyTo([p.geo.lat, p.geo.lng], Math.max(map.current.getZoom(), 14), { duration: 0.6 });
  };

  const locateAll = async () => {
    const todo = unpinned.slice(0, LOCATE_MAX);
    setLocating({ done: 0, total: todo.length });
    let found = 0;
    for (const [i, { task, geo }] of todo.entries()) {
      try {
        const [hit] = await geocode(geo.address);
        if (hit) {
          await taskActions.setField(task, field.id, { address: geo.address, lat: hit.lat, lng: hit.lng });
          found++;
        }
      } catch (e) {
        toast.error(errorMessage(e));
        break;
      }
      setLocating({ done: i + 1, total: todo.length });
    }
    setLocating(null);
    toast.success(`Located ${found} of ${todo.length} task(s)`);
  };

  return (
    <div className="flex h-full min-h-0">
      <div className="relative isolate min-w-0 flex-1">
        <div ref={box} className="h-full w-full bg-subtle" data-testid="map" />
        {!pinned.length && (
          <div className="pointer-events-none absolute inset-x-0 top-4 z-[500] flex justify-center">
            <div className="rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-fg-muted shadow-pop">No task here has a pinned {field.name} yet.</div>
          </div>
        )}
        {pinned.length > 0 && (
          <button className="btn btn-sm absolute right-3 bottom-6 z-[500] border border-line bg-surface shadow-pop" onClick={() => fit(true)} title="Show all pins">
            <Maximize size={13} /> Fit
          </button>
        )}
        {sel && (
          <div className="absolute bottom-6 left-3 z-[500] w-[300px] max-w-[calc(100%-24px)] rounded-xl border border-line bg-surface p-3 shadow-pop" data-testid="map-card">
            <div className="flex items-start gap-2">
              <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: safeColor(sel.task.status.color) }} />
              <button className={cn('min-w-0 flex-1 text-left text-[14px] font-semibold hover:underline', isDone(sel.task.status.type) && 'text-fg-muted line-through')} onClick={() => openTask(sel.task.id)}>
                {sel.task.name}
              </button>
              <button className="icon-btn h-6 w-6" onClick={() => setSelected(null)} aria-label="Close">
                <X size={13} />
              </button>
            </div>
            <div className="mt-1.5 flex items-start gap-1.5 text-xs text-fg-muted">
              <MapPin size={12} className="mt-0.5 shrink-0 text-[#E44C4C]" />
              <span className="line-clamp-2">{sel.geo.address}</span>
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <span className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-white uppercase" style={{ background: safeColor(sel.task.status.color) }}>
                {sel.task.status.name}
              </span>
              {sel.task.assignees.length > 0 && <AvatarGroup users={sel.task.assignees} size="xs" max={4} />}
              <span className="flex-1" />
              <a className="icon-btn h-7 w-7" href={`https://www.google.com/maps/search/?api=1&query=${sel.geo.lat},${sel.geo.lng}`} target="_blank" rel="noreferrer" title="Open in Google Maps">
                <ExternalLink size={13} />
              </a>
              <button className="btn btn-primary btn-sm" onClick={() => openTask(sel.task.id)}>
                Open task
              </button>
            </div>
          </div>
        )}
      </div>

      <aside className="hidden w-[290px] shrink-0 flex-col border-l border-line md:flex">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
          <MapPin size={14} className="text-[#E44C4C]" />
          {fields.length > 1 ? (
            <select className="input h-8 flex-1 py-0" value={field.id} onChange={(e) => setConfig({ mapFieldId: e.target.value })} aria-label="Location field">
              {fields.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="flex-1 truncate text-[13px] font-semibold">{field.name}</span>
          )}
          <span className="text-xs text-fg-faint tabular-nums">{pinned.length} pinned</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {unpinned.length > 0 && (
            <div className="mb-3 rounded-lg border border-[#F8AE00]/40 bg-[#F8AE00]/8 p-2.5">
              <div className="text-[12.5px] font-medium">{unpinned.length} task(s) have an address but no pin</div>
              <button className="btn btn-sm mt-2 w-full border border-line bg-surface" disabled={!!locating} onClick={locateAll}>
                {locating ? (
                  <>
                    <Loader2 size={13} className="animate-spin" /> Locating {locating.done}/{locating.total}…
                  </>
                ) : (
                  <>
                    <LocateFixed size={13} /> Locate {Math.min(unpinned.length, LOCATE_MAX)} from their address
                  </>
                )}
              </button>
            </div>
          )}
          {pinned.length > 0 && <div className="menu-label">On the map</div>}
          {pinned.map((p) => (
            <button key={p.task.id} onClick={() => focus(p)} className={cn('flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover', selected === p.task.id && 'bg-primary-soft')}>
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: safeColor(p.task.status.color) }} />
              <span className="min-w-0 flex-1">
                <span className={cn('block truncate text-[13px]', isDone(p.task.status.type) && 'text-fg-muted line-through')}>{p.task.name}</span>
                <span className="block truncate text-[11px] text-fg-faint">{p.geo.address}</span>
              </span>
            </button>
          ))}
          {(unpinned.length > 0 || missing > 0) && <div className="menu-label mt-2">Not on the map</div>}
          {unpinned.map(({ task, geo }) => (
            <Unplaced key={task.id} task={task} field={field} hint={geo.address} />
          ))}
          {missing > 0 && (
            <div className="px-2 py-1.5 text-[12px] text-fg-faint">
              {missing} task(s) without a {field.name} — set it on the task, or pick one below.
            </div>
          )}
          {visible
            .filter((t) => !locationValue(t.fields[field.id]))
            .slice(0, 30)
            .map((t) => (
              <Unplaced key={t.id} task={t} field={field} />
            ))}
        </div>
      </aside>
    </div>
  );
}

function Unplaced({ task, field, hint }: { task: Task; field: CustomField; hint?: string }) {
  return (
    <Popover render={({ close }) => <LocationEditor value={task.fields[field.id]} onChange={(v) => taskActions.setField(task, field.id, v)} close={close} />}>
      <button className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover" data-unplaced={task.name}>
        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: safeColor(task.status.color) }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px]">{task.name}</span>
          <span className="block truncate text-[11px] text-fg-faint">{hint ?? 'Set location…'}</span>
        </span>
      </button>
    </Popover>
  );
}
