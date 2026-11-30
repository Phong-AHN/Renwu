import { formulaError } from '../../lib/formula';
import { useState } from 'react';
import { toast } from 'sonner';
import { AtSign, Calendar, CheckSquare, ChevronDownSquare, DollarSign, Hash, Link2, Percent, Plus, Star, Tags, Trash2, Type, Users, Phone, MapPin, Sigma, Link, ThumbsUp } from 'lucide-react';
import { api, errorMessage, queryClient } from '../../lib/api';
import { useWorkspace, getWorkspaceData } from '../../lib/hooks';
import type { CustomField, FieldOption, FieldType } from '../../lib/types';
import { PALETTE, cn, uid } from '../../lib/utils';
import { Modal, ModalHeader } from '../ui/Modal';

export const FIELD_TYPES: { type: FieldType; label: string; icon: React.ReactNode }[] = [
  { type: 'dropdown', label: 'Dropdown', icon: <ChevronDownSquare size={15} /> },
  { type: 'text', label: 'Text', icon: <Type size={15} /> },
  { type: 'number', label: 'Number', icon: <Hash size={15} /> },
  { type: 'labels', label: 'Labels', icon: <Tags size={15} /> },
  { type: 'date', label: 'Date', icon: <Calendar size={15} /> },
  { type: 'checkbox', label: 'Checkbox', icon: <CheckSquare size={15} /> },
  { type: 'currency', label: 'Money', icon: <DollarSign size={15} /> },
  { type: 'rating', label: 'Rating', icon: <Star size={15} /> },
  { type: 'progress', label: 'Progress', icon: <Percent size={15} /> },
  { type: 'url', label: 'Website', icon: <Link2 size={15} /> },
  { type: 'email', label: 'Email', icon: <AtSign size={15} /> },
  { type: 'people', label: 'People', icon: <Users size={15} /> },
  { type: 'phone', label: 'Phone', icon: <Phone size={15} /> },
  { type: 'location', label: 'Location', icon: <MapPin size={15} /> },
  { type: 'formula', label: 'Formula', icon: <Sigma size={15} /> },
  { type: 'relationship', label: 'Relationship', icon: <Link size={15} /> },
  { type: 'voting', label: 'Voting', icon: <ThumbsUp size={15} /> },
];

export function CreateFieldModal({
  listId,
  spaceId,
  field,
  onClose,
  onCreated,
}: {
  listId?: string;
  spaceId?: string;
  field?: CustomField;
  onClose: () => void;
  onCreated?: (f: CustomField) => void;
}) {
  const wd = useWorkspace();
  const [type, setType] = useState<FieldType>(field?.type ?? 'dropdown');
  const [name, setName] = useState(field?.name ?? '');
  const [options, setOptions] = useState<FieldOption[]>(
    field?.config.options ?? [
      { id: uid(), name: 'Option 1', color: PALETTE[0] },
      { id: uid(), name: 'Option 2', color: PALETTE[2] },
    ],
  );
  const [currency, setCurrency] = useState(field?.config.currency ?? 'USD');
  const [expression, setExpression] = useState(field?.config.expression ?? '');
  const list = listId ? wd?.listMap.get(listId) : undefined;
  const [scope, setScope] = useState<'list' | 'space' | 'workspace'>(listId ? 'space' : spaceId ? 'space' : 'workspace');
  if (!wd) return null;
  const targetSpace = spaceId ?? list?.spaceId;

  const save = async () => {
    if (!name.trim()) return toast.error('Field name is required');
    const config: CustomField['config'] = {};
    if (type === 'dropdown' || type === 'labels') config.options = options.filter((o) => o.name.trim());
    if (type === 'currency') config.currency = currency;
    if (type === 'rating') config.max = 5;
    if (type === 'formula') {
      const err = formulaError(expression, (getWorkspaceData()?.fields ?? []).map((f) => f.name));
      if (err) return toast.error(`Formula: ${err}`);
      config.expression = expression.trim();
    }
    try {
      let saved: CustomField;
      if (field) saved = await api.patch<CustomField>(`/custom-fields/${field.id}`, { name, config });
      else
        saved = await api.post<CustomField>('/custom-fields', {
          workspaceId: wd.ws.id,
          name,
          type,
          config,
          listId: scope === 'list' ? listId : null,
          spaceId: scope === 'space' ? targetSpace : null,
        });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      toast.success(field ? 'Field updated' : 'Field created');
      onCreated?.(saved);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Modal open onClose={onClose} width={560}>
      <ModalHeader title={field ? 'Edit custom field' : 'Create custom field'} onClose={onClose} />
      <div className="space-y-4 p-5">
        {!field && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Field type</label>
            <div className="grid grid-cols-4 gap-1.5">
              {FIELD_TYPES.map((t) => (
                <button
                  key={t.type}
                  onClick={() => setType(t.type)}
                  className={cn(
                    'flex items-center gap-2 rounded-md border px-2 py-1.5 text-[12px]',
                    type === t.type ? 'border-primary bg-primary-soft text-primary' : 'border-line text-fg-muted hover:bg-hover',
                  )}
                >
                  {t.icon}
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">Field name</label>
          <input autoFocus className="input h-9" placeholder="e.g. Budget, Channel, Customer" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {(type === 'dropdown' || type === 'labels') && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Options</label>
            <div className="space-y-1.5">
              {options.map((o, i) => (
                <div key={o.id} className="flex items-center gap-2">
                  <button
                    className="h-5 w-5 shrink-0 rounded-full"
                    style={{ background: o.color }}
                    onClick={() => setOptions((opts) => opts.map((x) => (x.id === o.id ? { ...x, color: PALETTE[(PALETTE.indexOf(x.color) + 1) % PALETTE.length] } : x)))}
                    title="Click to change color"
                  />
                  <input
                    className="input"
                    value={o.name}
                    onChange={(e) => setOptions((opts) => opts.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)))}
                  />
                  <button className="icon-btn" onClick={() => setOptions((opts) => opts.filter((x) => x.id !== o.id))} disabled={options.length <= 1}>
                    <Trash2 size={14} />
                  </button>
                  {i === options.length - 1 && null}
                </div>
              ))}
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setOptions((o) => [...o, { id: uid(), name: `Option ${o.length + 1}`, color: PALETTE[o.length % PALETTE.length] }])}
              >
                <Plus size={13} /> Add option
              </button>
            </div>
          </div>
        )}
        {type === 'formula' && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Formula</label>
            <input className="input h-9 font-mono" placeholder="{Budget} * 1.1   or   round({points} / 2)" value={expression} onChange={(e) => setExpression(e.target.value)} />
            <p className="mt-1 text-[11px] text-fg-faint">Use {'{Field name}'}, {'{points}'}, {'{estimate}'} (minutes), {'{tracked}'} (hours) with + − × ÷ ( ) and round, min, max, abs.</p>
          </div>
        )}
        {type === 'currency' && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Currency</label>
            <select className="input h-9" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {['USD', 'EUR', 'VND', 'GBP', 'JPY', 'SGD', 'AUD'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        )}
        {!field && (listId || spaceId) && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Available in</label>
            <div className="flex gap-1.5">
              {(listId ? (['list', 'space', 'workspace'] as const) : (['space', 'workspace'] as const)).map((s) => (
                <button
                  key={s}
                  onClick={() => setScope(s)}
                  className={cn('btn btn-sm border', scope === s ? 'border-primary bg-primary-soft text-primary' : 'border-line text-fg-muted')}
                >
                  {s === 'list' ? `This List (${list?.name})` : s === 'space' ? `Space (${wd.spaceMap.get(targetSpace!)?.name})` : 'Entire Workspace'}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" onClick={save}>
          {field ? 'Save' : 'Create field'}
        </button>
      </div>
    </Modal>
  );
}
