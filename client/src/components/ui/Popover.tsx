import {
  cloneElement,
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  FloatingNode,
  FloatingPortal,
  FloatingTree,
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useClick,
  useDismiss,
  useFloating,
  useFloatingNodeId,
  useFloatingParentNodeId,
  useHover,
  useInteractions,
  useMergeRefs,
  useRole,
  safePolygon,
  type Placement,
} from '@floating-ui/react';
import { cn } from '../../lib/utils';

interface PopoverProps {
  children: ReactElement;
  render: (api: { close: () => void }) => ReactNode;
  placement?: Placement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  offsetPx?: number;
  className?: string;
  matchWidth?: boolean;
}

/** Click-triggered floating panel. Supports nesting (child popovers don't dismiss parents). */
export function Popover(props: PopoverProps) {
  const parentId = useFloatingParentNodeId();
  if (parentId === null) {
    return (
      <FloatingTree>
        <PopoverInner {...props} />
      </FloatingTree>
    );
  }
  return <PopoverInner {...props} />;
}

function PopoverInner({
  children,
  render,
  placement = 'bottom-start',
  open: controlled,
  onOpenChange,
  disabled,
  offsetPx = 4,
  className,
  matchWidth,
}: PopoverProps) {
  const [uncontrolled, setUncontrolled] = useState(false);
  const open = controlled ?? uncontrolled;
  const setOpen = (v: boolean) => {
    onOpenChange?.(v);
    if (controlled === undefined) setUncontrolled(v);
  };
  const nodeId = useFloatingNodeId();
  const { refs, floatingStyles, context } = useFloating({
    nodeId,
    open,
    onOpenChange: setOpen,
    placement,
    middleware: [
      offset(offsetPx),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight, rects, elements }) {
          elements.floating.style.maxHeight = `${Math.max(180, availableHeight)}px`;
          if (matchWidth) elements.floating.style.minWidth = `${rects.reference.width}px`;
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  });
  const click = useClick(context, { enabled: !disabled });
  const dismiss = useDismiss(context, { bubbles: { escapeKey: false } });
  const role = useRole(context, { role: 'dialog' });
  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss, role]);
  const child = isValidElement(children) ? (children as ReactElement<any>) : null;
  const childRef = (child?.props as any)?.ref;
  const ref = useMergeRefs([refs.setReference, childRef]);

  return (
    <FloatingNode id={nodeId}>
      {child &&
        cloneElement(
          child,
          getReferenceProps({
            ...child.props,
            ref,
            onClick: (e: React.MouseEvent) => {
              e.stopPropagation();
              // Fallback anchor: if the trigger component didn't forward its ref,
              // anchor to the element that was actually clicked instead of (0, 0).
              const current = refs.domReference.current;
              if (!current || !current.isConnected) refs.setReference(e.currentTarget as Element);
              child.props.onClick?.(e);
            },
            'data-open': open ? 'true' : undefined,
          } as any),
        )}
      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps({
              onClick: (e: React.MouseEvent) => e.stopPropagation(),
              onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
            })}
            data-popover=""
            className={cn('z-50 flex flex-col outline-none animate-fade', className)}
          >
            {render({ close: () => setOpen(false) })}
          </div>
        </FloatingPortal>
      )}
    </FloatingNode>
  );
}

/** Lightweight hover tooltip. */
export function Tooltip({ content, children, placement = 'top' }: { content: ReactNode; children: ReactElement; placement?: Placement }) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    middleware: [offset(6), flip(), shift({ padding: 6 })],
    whileElementsMounted: autoUpdate,
  });
  const hover = useHover(context, { delay: { open: 350, close: 0 }, handleClose: safePolygon() });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover]);
  const child = children as ReactElement<any>;
  const ref = useMergeRefs([refs.setReference, (child.props as any)?.ref]);
  if (!content) return children;
  return (
    <>
      {cloneElement(child, getReferenceProps({ ...child.props, ref } as any))}
      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            className="pointer-events-none z-[70] max-w-xs rounded-md bg-[#1f1c2c] px-2 py-1 text-xs font-medium text-white shadow-lg dark:bg-[#3a3b42]"
          >
            {content}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}

export function MenuItem({
  icon,
  children,
  onClick,
  danger,
  right,
  active,
  className,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  right?: ReactNode;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cn('menu-item', danger && 'text-[#E44C4C]', className)}
      data-active={active ? 'true' : undefined}
      onClick={onClick}
    >
      {icon && <span className={cn('flex w-4 shrink-0 justify-center', danger ? 'text-[#E44C4C]' : 'text-fg-muted')}>{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
      {right}
    </button>
  );
}
