import { useState } from 'react';
import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  nextMonday,
  nextSaturday,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { atDueTime, cn } from '../../lib/utils';

const quick = () => {
  const now = new Date();
  return [
    { label: 'Today', date: now, hint: format(now, 'EEE') },
    { label: 'Tomorrow', date: addDays(now, 1), hint: format(addDays(now, 1), 'EEE') },
    { label: 'This weekend', date: nextSaturday(now), hint: format(nextSaturday(now), 'EEE') },
    { label: 'Next week', date: nextMonday(now), hint: format(nextMonday(now), 'EEE') },
    { label: 'Next weekend', date: addDays(nextSaturday(now), 7), hint: format(addDays(nextSaturday(now), 7), 'd MMM') },
    { label: '2 weeks', date: addDays(now, 14), hint: format(addDays(now, 14), 'd MMM') },
    { label: '4 weeks', date: addDays(now, 28), hint: format(addDays(now, 28), 'd MMM') },
  ];
};

export function DatePicker({
  value,
  onChange,
  title,
  hasTime,
}: {
  value: string | null | undefined;
  /** `withTime` is true when the user picked a time of day (otherwise it's an all-day date). */
  onChange: (iso: string | null, withTime?: boolean) => void;
  title?: string;
  hasTime?: boolean;
}) {
  const selected = value ? new Date(value) : null;
  const [month, setMonth] = useState(() => startOfMonth(selected ?? new Date()));
  const [time, setTime] = useState<string | null>(() => (hasTime && selected ? format(selected, 'HH:mm') : null));
  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(month), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 }),
  });
  const withTime = (d: Date, t: string | null) => {
    if (!t) return atDueTime(d);
    const [h, m] = t.split(':').map(Number);
    const x = new Date(d);
    x.setHours(h || 0, m || 0, 0, 0);
    return x;
  };
  const pick = (d: Date) => onChange(withTime(d, time).toISOString(), !!time);
  const changeTime = (t: string | null) => {
    setTime(t);
    if (selected) onChange(withTime(selected, t).toISOString(), !!t);
  };

  return (
    <div className="menu flex w-[460px] p-0">
      <div className="w-[170px] border-r border-line p-1.5">
        {title && <div className="menu-label">{title}</div>}
        {quick().map((q) => (
          <button key={q.label} className="menu-item justify-between" onClick={() => pick(q.date)}>
            <span>{q.label}</span>
            <span className="text-xs text-fg-faint">{q.hint}</span>
          </button>
        ))}
        <div className="menu-sep" />
        <button className="menu-item text-fg-muted" onClick={() => onChange(null)} disabled={!value}>
          Clear
        </button>
      </div>
      <div className="flex-1 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[13px] font-semibold">{format(month, 'MMMM yyyy')}</span>
          <div className="flex items-center gap-0.5">
            <button className="btn btn-ghost btn-sm" onClick={() => setMonth(startOfMonth(new Date()))}>
              Today
            </button>
            <button className="icon-btn" onClick={() => setMonth(addMonths(month, -1))}>
              <ChevronLeft size={15} />
            </button>
            <button className="icon-btn" onClick={() => setMonth(addMonths(month, 1))}>
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] font-medium text-fg-faint">
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => (
            <div key={d} className="py-1">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-0.5 text-center text-[12px]">
          {days.map((d) => {
            const sel = selected && isSameDay(d, selected);
            return (
              <button
                key={d.toISOString()}
                onClick={() => pick(d)}
                className={cn(
                  'mx-auto flex h-8 w-8 items-center justify-center rounded-full transition-colors',
                  !isSameMonth(d, month) && 'text-fg-faint',
                  sel ? 'bg-primary font-semibold text-white' : 'hover:bg-hover',
                  !sel && isToday(d) && 'font-semibold text-primary ring-1 ring-primary/40',
                )}
              >
                {format(d, 'd')}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex items-center gap-2 border-t border-line pt-2">
          <Clock size={13} className="text-fg-faint" />
          {time === null ? (
            <button className="text-xs text-fg-muted hover:text-primary" onClick={() => changeTime('09:00')}>
              Add time
            </button>
          ) : (
            <>
              <input type="time" className="input h-7 w-[110px] px-2 text-xs" value={time} onChange={(e) => e.target.value && changeTime(e.target.value)} />
              <button className="icon-btn h-6 w-6" title="Remove time" onClick={() => changeTime(null)}>
                <X size={12} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
