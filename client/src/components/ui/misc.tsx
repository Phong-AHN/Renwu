import { Check, Flag, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn, PALETTE, priorityMeta, readableTextColor } from '../../lib/utils';

export function Spinner({ className, size = 18 }: { className?: string; size?: number }) {
  return <Loader2 size={size} className={cn('animate-spin text-fg-faint', className)} />;
}

export function PageLoader() {
  return (
    <div className="flex h-full w-full items-center justify-center">
      <Spinner size={24} />
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon && <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">{icon}</div>}
      <p className="text-[15px] font-semibold">{title}</p>
      {description && <p className="mt-1 max-w-sm text-[13px] text-fg-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Checkbox({ checked, onChange, className, round }: { checked: boolean; onChange: (v: boolean) => void; className?: string; round?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={cn(
        'inline-flex h-4 w-4 shrink-0 items-center justify-center border transition-colors',
        round ? 'rounded-full' : 'rounded',
        checked ? 'border-primary bg-primary text-white' : 'border-line-strong bg-surface hover:border-primary',
        className,
      )}
    >
      {checked && <Check size={11} strokeWidth={3} />}
    </button>
  );
}

export function PriorityFlag({ priority, size = 14, showLabel }: { priority: number | null; size?: number; showLabel?: boolean }) {
  const meta = priorityMeta(priority);
  if (!meta) return showLabel ? <span className="text-fg-faint">—</span> : <Flag size={size} className="text-fg-faint" />;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Flag size={size} fill={meta.color} color={meta.color} />
      {showLabel && <span className="text-[13px]">{meta.label}</span>}
    </span>
  );
}

export function StatusPill({ name, color, className, onClick }: { name: string; color: string; className?: string; onClick?: () => void }) {
  return (
    <span className={cn('status-pill', className)} style={{ background: color, color: readableTextColor(color) }} onClick={onClick}>
      {name}
    </span>
  );
}

export function StatusDot({ color, done, size = 12 }: { color: string; done?: boolean; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full"
      style={{
        width: size,
        height: size,
        border: `2px solid ${color}`,
        background: done ? color : 'transparent',
      }}
    >
      {done && <Check size={size - 4} strokeWidth={4} color="#fff" />}
    </span>
  );
}

export function TagChip({ name, color, onRemove }: { name: string; color: string; onRemove?: () => void }) {
  return (
    <span
      className="inline-flex h-5 max-w-[140px] items-center gap-1 rounded px-1.5 text-[11px] font-medium"
      style={{ background: `${color}22`, color }}
    >
      <span className="truncate">{name}</span>
      {onRemove && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="opacity-60 hover:opacity-100"
        >
          ×
        </button>
      )}
    </span>
  );
}

export function ColorSwatches({ value, onChange, colors = PALETTE }: { value?: string | null; onChange: (c: string) => void; colors?: string[] }) {
  return (
    <div className="grid grid-cols-8 gap-1.5 p-1">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          className={cn('flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110', value === c && 'ring-2 ring-offset-2 ring-offset-surface')}
          style={{ background: c, ['--tw-ring-color' as any]: c }}
          onClick={() => onChange(c)}
        >
          {value === c && <Check size={12} color="#fff" strokeWidth={3} />}
        </button>
      ))}
    </div>
  );
}

export function SpaceIcon({ name, color, size = 20, className }: { name: string; color: string; size?: number; className?: string }) {
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-md font-bold text-white', className)}
      style={{ background: color, width: size, height: size, fontSize: size * 0.5 }}
    >
      {name.trim()[0]?.toUpperCase() ?? '?'}
    </span>
  );
}

export function ProgressBar({ value, color = '#7B68EE', className }: { value: number; color?: string; className?: string }) {
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-hover', className)}>
      <div className="h-full rounded-full transition-all" style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`, background: color }} />
    </div>
  );
}

export function ProgressRing({ value, size = 40, stroke = 4, color = '#7B68EE' }: { value: number; size?: number; stroke?: number; color?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--line)" strokeWidth={stroke} fill="none" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={color}
        strokeWidth={stroke}
        fill="none"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(1, Math.max(0, value)))}
        strokeLinecap="round"
        className="transition-all duration-500"
      />
    </svg>
  );
}

export function Logo({ size = 24 }: { size?: number }) {
  return <img src="/logo.svg" width={size} height={size} alt="TaskFlow" className="shrink-0" />;
}
