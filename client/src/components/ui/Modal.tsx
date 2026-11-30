import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { create } from 'zustand';
import { cn } from '../../lib/utils';

export function Modal({
  open,
  onClose,
  children,
  className,
  width = 520,
  align = 'top',
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  width?: number | string;
  align?: 'top' | 'center';
}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Let open popovers / editor suggestions handle Escape first.
      if (document.querySelector('[data-popover]') || document.querySelector('[data-suggestion]')) return;
      const modals = document.querySelectorAll('[data-modal]');
      const mine = modalRef.current;
      if (modals.length && modals[modals.length - 1] !== mine) return;
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const modalRef = useRef<HTMLDivElement>(null);
  if (!open) return null;
  return createPortal(
    <div
      ref={modalRef}
      data-modal=""
      className={cn(
        'fixed inset-0 z-40 flex justify-center overflow-y-auto bg-[#0f0d1a]/45 p-2 animate-fade sm:p-4',
        align === 'center' ? 'items-center' : 'items-start pt-[8vh]',
      )}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn('card w-full shadow-pop animate-pop', className)}
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ModalHeader({ title, onClose, children }: { title: ReactNode; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
      <h2 className="flex-1 text-[15px] font-semibold">{title}</h2>
      {children}
      <button className="icon-btn" onClick={onClose} aria-label="Close">
        <X size={16} />
      </button>
    </div>
  );
}

/* ----------------------------- Confirm / prompt ----------------------------- */

interface DialogState {
  dialog:
    | null
    | {
        kind: 'confirm' | 'prompt';
        title: string;
        message?: string;
        confirmText?: string;
        danger?: boolean;
        defaultValue?: string;
        placeholder?: string;
        resolve: (v: any) => void;
      };
}
const useDialog = create<DialogState>(() => ({ dialog: null }));

export function confirmDialog(opts: { title: string; message?: string; confirmText?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => useDialog.setState({ dialog: { kind: 'confirm', ...opts, resolve } }));
}

export function promptDialog(opts: { title: string; defaultValue?: string; placeholder?: string; confirmText?: string }): Promise<string | null> {
  return new Promise((resolve) => useDialog.setState({ dialog: { kind: 'prompt', ...opts, resolve } }));
}

export function DialogHost() {
  const dialog = useDialog((s) => s.dialog);
  const [value, setValue] = useState('');
  useEffect(() => setValue(dialog?.defaultValue ?? ''), [dialog]);
  if (!dialog) return null;
  const finish = (v: any) => {
    dialog.resolve(v);
    useDialog.setState({ dialog: null });
  };
  const cancel = () => finish(dialog.kind === 'confirm' ? false : null);
  const ok = () => {
    if (dialog.kind === 'prompt') {
      if (!value.trim()) return;
      finish(value.trim());
    } else finish(true);
  };
  return (
    <Modal open onClose={cancel} width={420} align="center">
      <div className="p-5">
        <h3 className="text-[15px] font-semibold">{dialog.title}</h3>
        {dialog.message && <p className="mt-2 text-[13px] leading-relaxed text-fg-muted">{dialog.message}</p>}
        {dialog.kind === 'prompt' && (
          <input
            autoFocus
            className="input mt-3 h-9"
            value={value}
            placeholder={dialog.placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ok()}
          />
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn btn-secondary" onClick={cancel}>
            Cancel
          </button>
          <button autoFocus={dialog.kind === 'confirm'} className={cn('btn', dialog.danger ? 'btn-danger' : 'btn-primary')} onClick={ok}>
            {dialog.confirmText ?? (dialog.kind === 'prompt' ? 'Save' : 'Confirm')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
