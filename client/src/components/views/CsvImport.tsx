import { useState } from 'react';
import { toast } from 'sonner';
import { FileUp, Loader2 } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace } from '../../lib/hooks';
import { parseCsv } from '../../lib/csv';
import { Modal, ModalHeader } from '../ui/Modal';

/** Map CSV columns to task properties, preview, then create the tasks in a List. */
export function CsvImportModal({ listId, onClose }: { listId: string; onClose: () => void }) {
  const wd = useWorkspace()!;
  const list = wd.listMap.get(listId);
  const fields = wd.fieldsForList(listId).filter((f) => ['text', 'number', 'url', 'email', 'currency', 'rating', 'progress', 'checkbox', 'date', 'dropdown'].includes(f.type));
  const targets: [string, string][] = [
    ['', '— skip —'],
    ['name', 'Task name'],
    ['description', 'Description'],
    ['status', 'Status'],
    ['priority', 'Priority'],
    ['startDate', 'Start date'],
    ['dueDate', 'Due date'],
    ['assignees', 'Assignees (emails or names)'],
    ['tags', 'Tags'],
    ['timeEstimate', 'Time estimate (minutes)'],
    ['points', 'Sprint points'],
    ...fields.map((f) => [`cf:${f.id}`, f.name] as [string, string]),
  ];
  const [rows, setRows] = useState<string[][] | null>(null);
  const [map, setMap] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const guess = (h: string) => {
    const k = h.trim().toLowerCase();
    const hit = targets.find(([id, label]) => id && (label.toLowerCase() === k || id.toLowerCase() === k));
    if (hit) return hit[0];
    if (/^(task|title|name|tên|task name)/.test(k)) return 'name';
    if (/desc|mô tả|content/.test(k)) return 'description';
    if (/status|trạng thái/.test(k)) return 'status';
    if (/prior|ưu tiên/.test(k)) return 'priority';
    if (/due|deadline|hạn/.test(k)) return 'dueDate';
    if (/start|bắt đầu/.test(k)) return 'startDate';
    if (/assign|owner|người/.test(k)) return 'assignees';
    if (/tag|label|nhãn/.test(k)) return 'tags';
    if (/estimate/.test(k)) return 'timeEstimate';
    if (/point/.test(k)) return 'points';
    return '';
  };
  const load = async (file: File) => {
    const parsed = parseCsv(await file.text());
    if (parsed.length < 2) return toast.error('The file needs a header row and at least one task');
    setRows(parsed);
    setMap(parsed[0].map(guess));
  };
  const body = rows?.slice(1) ?? [];
  const build = () =>
    body
      .map((r) => {
        const out: Record<string, any> = { fields: {} };
        map.forEach((target, i) => {
          const v = (r[i] ?? '').trim();
          if (!target || !v) return;
          if (target.startsWith('cf:')) {
            const f = fields.find((x) => `cf:${x.id}` === target)!;
            out.fields[f.id] =
              f.type === 'checkbox' ? /^(1|yes|true|x|có)$/i.test(v) : ['number', 'currency', 'rating', 'progress'].includes(f.type) ? Number(v.replace(/[^\d.-]/g, '')) : f.type === 'dropdown' ? (f.config.options ?? []).find((o) => o.name.toLowerCase() === v.toLowerCase())?.id : f.type === 'date' ? new Date(v).toISOString() : v;
          } else if (target === 'assignees' || target === 'tags') out[target] = v.split(/[,;|]/).map((x) => x.trim()).filter(Boolean);
          else if (target === 'timeEstimate' || target === 'points') out[target] = Number(v) || undefined;
          else if (target === 'startDate' || target === 'dueDate') {
            const d = new Date(v);
            if (!Number.isNaN(d.getTime())) out[target] = d.toISOString();
          } else out[target] = v;
        });
        return out;
      })
      .filter((r) => r.name);
  const ready = map.includes('name');
  const run = async () => {
    const data = build();
    if (!data.length) return toast.error('No rows have a task name');
    setBusy(true);
    try {
      let created = 0;
      for (let i = 0; i < data.length; i += 500) created += (await api.post<{ created: number }>(`/lists/${listId}/import`, { rows: data.slice(i, i + 500) })).created;
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      toast.success(`${created} task(s) imported into ${list?.name}`);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} width={760}>
      <ModalHeader title={`Import CSV into ${list?.name ?? 'List'}`} onClose={onClose} />
      {!rows ? (
        <label className="m-5 flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line p-10 text-center text-[13px] text-fg-muted hover:bg-hover">
          <FileUp size={28} className="text-fg-faint" />
          Choose a .csv file (first row = column names)
          <span className="text-xs text-fg-faint">Exports from Excel, Google Sheets, Trello, Asana, Jira… all work</span>
          <input type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
        </label>
      ) : (
        <div className="space-y-4 p-5">
          <p className="text-[13px] text-fg-muted">
            {body.length} row(s). Match each column to a task property{ready ? '' : ' — “Task name” is required'}.
          </p>
          <div className="max-h-[50vh] overflow-auto rounded-lg border border-line">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-subtle">
                <tr>
                  {rows[0].map((h, i) => (
                    <th key={i} className="min-w-[150px] border-b border-line p-2 text-left align-top">
                      <div className="mb-1 truncate font-semibold">{h || `Column ${i + 1}`}</div>
                      <select className="input h-7 py-0 text-xs" value={map[i] ?? ''} onChange={(e) => setMap(map.map((m, j) => (j === i ? e.target.value : m)))}>
                        {targets.map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {body.slice(0, 8).map((r, i) => (
                  <tr key={i} className="border-b border-line last:border-b-0">
                    {rows[0].map((_, j) => (
                      <td key={j} className="max-w-[220px] truncate p-2 text-fg-muted">
                        {r[j]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {body.length > 8 && <p className="text-xs text-fg-faint">Showing the first 8 rows.</p>}
        </div>
      )}
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        {rows && (
          <button className="btn btn-primary" disabled={!ready || busy} onClick={run}>
            {busy && <Loader2 size={14} className="animate-spin" />} Import {build().length} task(s)
          </button>
        )}
      </div>
    </Modal>
  );
}
