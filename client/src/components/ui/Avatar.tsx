import { UserPlus } from 'lucide-react';
import type { User } from '../../lib/types';
import { cn, initials } from '../../lib/utils';
import { Tooltip } from './Popover';

const SIZES = { xs: 'h-5 w-5 text-[9px]', sm: 'h-6 w-6 text-[10px]', md: 'h-7 w-7 text-[11px]', lg: 'h-9 w-9 text-[13px]', xl: 'h-16 w-16 text-xl' };

export function Avatar({
  user,
  size = 'sm',
  className,
  tooltip = true,
  ring,
}: {
  user: Pick<User, 'name' | 'color' | 'avatarUrl'> | null | undefined;
  size?: keyof typeof SIZES;
  className?: string;
  tooltip?: boolean;
  ring?: boolean;
}) {
  if (!user) return null;
  const el = (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none',
        SIZES[size],
        ring && 'ring-2 ring-app',
        className,
      )}
      style={{ background: user.avatarUrl ? undefined : user.color }}
    >
      {user.avatarUrl ? <img src={user.avatarUrl} alt="" className="h-full w-full rounded-full object-cover" /> : initials(user.name)}
    </span>
  );
  return tooltip ? <Tooltip content={user.name}>{el}</Tooltip> : el;
}

export function AvatarGroup({ users, max = 3, size = 'sm' }: { users: User[]; max?: number; size?: keyof typeof SIZES }) {
  if (!users.length) return null;
  const shown = users.slice(0, max);
  const rest = users.length - shown.length;
  return (
    <span className="flex items-center -space-x-1.5">
      {shown.map((u) => (
        <Avatar key={u.id} user={u} size={size} ring />
      ))}
      {rest > 0 && (
        <span className={cn('inline-flex items-center justify-center rounded-full bg-hover font-semibold text-fg-muted ring-2 ring-app', SIZES[size])}>
          +{rest}
        </span>
      )}
    </span>
  );
}

export function EmptyAvatar({ size = 'sm' }: { size?: keyof typeof SIZES }) {
  return (
    <span
      className={cn(
        'inline-flex items-center justify-center rounded-full border border-dashed border-line-strong text-fg-faint',
        SIZES[size],
      )}
    >
      <UserPlus size={size === 'xs' ? 10 : 12} />
    </span>
  );
}
