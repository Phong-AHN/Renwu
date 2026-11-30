import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, MapPin, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { getWorkspaceData } from '../../lib/hooks';
import { locationValue, type GeoValue } from '../../lib/utils';

export interface GeoResult {
  address: string;
  lat: number;
  lng: number;
}

/** Look an address up through the server's geocoder proxy. */
export const geocode = (q: string) => api.get<GeoResult[]>(`/geocode?workspaceId=${getWorkspaceData()?.ws.id ?? ''}&q=${encodeURIComponent(q)}`);

/** Location field editor: search an address and pin it (stores { address, lat, lng }). */
export function LocationEditor({ value, onChange, close }: { value: unknown; onChange: (v: GeoValue | null) => void; close: () => void }) {
  const cur = locationValue(value);
  const [q, setQ] = useState(cur?.address ?? '');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 450);
    return () => clearTimeout(t);
  }, [q]);
  const searching = term.length >= 3 && !(cur?.lat !== undefined && term === cur.address);
  const { data, isFetching, error } = useQuery({ queryKey: ['geocode', term], queryFn: () => geocode(term), enabled: searching, staleTime: Infinity, retry: false });
  const pick = (v: GeoValue | null) => {
    onChange(v);
    close();
  };
  return (
    <div className="menu w-[340px] p-2">
      <div className="relative">
        <MapPin size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-[#E44C4C]" />
        <input
          autoFocus
          className="input pl-8"
          value={q}
          placeholder="Search an address or place…"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && data?.length) pick(data[0]);
          }}
        />
        {isFetching && <Loader2 size={14} className="absolute top-1/2 right-2.5 -translate-y-1/2 animate-spin text-fg-faint" />}
      </div>
      {cur?.lat !== undefined && (
        <div className="mt-1.5 px-1 text-[11px] text-fg-faint">
          Pinned at {cur.lat.toFixed(5)}, {cur.lng!.toFixed(5)}
        </div>
      )}
      <div className="mt-1 max-h-[240px] overflow-y-auto">
        {searching && error && <div className="px-2 py-2 text-xs text-[#E44C4C]">{errorMessage(error)}</div>}
        {searching && data && !data.length && !isFetching && <div className="px-2 py-2 text-xs text-fg-faint">No places found</div>}
        {searching &&
          data?.map((r) => (
            <button key={`${r.lat},${r.lng}`} className="menu-item items-start py-1.5 text-left" onClick={() => pick(r)}>
              <MapPin size={13} className="mt-0.5 shrink-0 text-fg-faint" />
              <span className="line-clamp-2 text-[12.5px] leading-snug">{r.address}</span>
            </button>
          ))}
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 border-t border-line pt-1.5">
        {cur && (
          <button className="btn btn-ghost btn-sm text-[#E44C4C]" onClick={() => pick(null)}>
            <X size={13} /> Clear
          </button>
        )}
        <span className="flex-1" />
        {q.trim() && q.trim() !== cur?.address && (
          <button className="btn btn-ghost btn-sm" title="Save the text without a map pin" onClick={() => pick({ address: q.trim() })}>
            Save as text
          </button>
        )}
        <button className="btn btn-ghost btn-sm" onClick={close}>
          Cancel
        </button>
      </div>
      <div className="mt-1 px-1 text-[10px] text-fg-faint">Search by OpenStreetMap Nominatim</div>
    </div>
  );
}
