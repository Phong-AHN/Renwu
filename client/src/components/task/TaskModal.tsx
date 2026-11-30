import { createPortal } from 'react-dom';
import { useEffect } from 'react';
import { useUI } from '../../store/ui';
import { TaskDetailView } from './TaskDetail';

/** ClickUp-style large task overlay, driven by ?task=<id>. */
export function TaskModal() {
  const taskId = useUI((s) => s.taskId);
  const openTask = useUI((s) => s.openTask);
  const close = () => openTask(null);

  useEffect(() => {
    if (!taskId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-popover]') || document.querySelector('[data-suggestion]')) return;
      if (document.querySelectorAll('[data-modal]').length > 1) return;
      const active = document.activeElement as HTMLElement | null;
      if (active?.isContentEditable || active?.tagName === 'TEXTAREA' || active?.tagName === 'INPUT') {
        active.blur();
        return;
      }
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  if (!taskId) return null;
  return createPortal(
    <div
      data-modal=""
      className="fixed inset-0 z-30 flex items-stretch justify-center bg-[#0f0d1a]/45 p-0 animate-fade sm:p-3 md:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="flex h-full w-full max-w-[1320px] flex-col overflow-hidden border-line bg-app shadow-pop animate-pop sm:rounded-xl sm:border">
        <TaskDetailView key={taskId} taskId={taskId} mode="modal" onClose={close} />
      </div>
    </div>,
    document.body,
  );
}
