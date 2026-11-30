import {
  BookOpen,
  Bug,
  Calendar,
  Check,
  CheckCircle2,
  CircleDot,
  Diamond,
  FileText,
  Flag,
  Lightbulb,
  Megaphone,
  Rocket,
  Star,
  Target,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useWorkspace } from '../../lib/hooks';
import type { TaskType } from '../../lib/types';

/** Icons offered for custom task types (stored by name). */
export const TYPE_ICONS: Record<string, LucideIcon> = {
  'circle-dot': CircleDot,
  bug: Bug,
  star: Star,
  diamond: Diamond,
  flag: Flag,
  zap: Zap,
  book: BookOpen,
  users: Users,
  calendar: Calendar,
  check: CheckCircle2,
  lightbulb: Lightbulb,
  target: Target,
  rocket: Rocket,
  wrench: Wrench,
  file: FileText,
  megaphone: Megaphone,
};

export function TypeIcon({ type, size = 13 }: { type: Pick<TaskType, 'icon' | 'color' | 'name'>; size?: number }) {
  const Icon = TYPE_ICONS[type.icon] ?? CircleDot;
  return <Icon size={size} style={{ color: type.color }} className="shrink-0" aria-label={type.name} />;
}

/** Small inline icon for a task's custom type (nothing for plain tasks). */
export function TaskTypeBadge({ typeId, size = 13 }: { typeId?: string | null; size?: number }) {
  const wd = useWorkspace();
  const type = typeId ? wd?.typeMap.get(typeId) : undefined;
  if (!type) return null;
  return (
    <span title={type.name} className="inline-flex">
      <TypeIcon type={type} size={size} />
    </span>
  );
}

export function TypeMenu({ value, onChange }: { value: string | null | undefined; onChange: (typeId: string | null) => void }) {
  const wd = useWorkspace();
  const types = wd?.taskTypes ?? [];
  return (
    <div className="menu w-[220px]">
      <div className="menu-label">Task type</div>
      <button className="menu-item" onClick={() => onChange(null)}>
        <CircleDot size={14} className="text-fg-muted" /> <span className="flex-1">Task</span>
        {!value && <Check size={14} className="text-primary" />}
      </button>
      {types.map((t) => (
        <button key={t.id} className="menu-item" onClick={() => onChange(t.id)}>
          <TypeIcon type={t} size={14} /> <span className="flex-1 truncate">{t.name}</span>
          {value === t.id && <Check size={14} className="text-primary" />}
        </button>
      ))}
      {!types.length && <div className="px-2 py-2 text-xs text-fg-faint">Add types like Bug or Milestone in Settings → Task types.</div>}
    </div>
  );
}
