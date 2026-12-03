import { useEffect, useMemo, useRef } from 'react';
import { BubbleMenu, EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Link from '@tiptap/extension-link';
import Underline from '@tiptap/extension-underline';
import Highlight from '@tiptap/extension-highlight';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Mention from '@tiptap/extension-mention';
import Image from '@tiptap/extension-image';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import TextStyle from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import Youtube from '@tiptap/extension-youtube';
import { insertImages } from './media';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCursor from '@tiptap/extension-collaboration-cursor';
import type { CollabProvider } from '../../lib/collab';
import { Baseline, Bold, Code, Highlighter, Italic, Link2, List, ListOrdered, Strikethrough, Underline as UnderlineIcon, CheckSquare, Heading2 } from 'lucide-react';
import { SlashCommand, MentionList, popupRenderer } from './suggestion';
import { getWorkspaceData } from '../../lib/hooks';
import { cn } from '../../lib/utils';

export interface RichEditorProps {
  value: string;
  onChange?: (html: string) => void;
  onBlur?: (html: string) => void;
  onSubmit?: (html: string) => void;
  placeholder?: string;
  editable?: boolean;
  slash?: boolean;
  mentions?: boolean;
  autofocus?: boolean;
  className?: string;
  compact?: boolean;
  editorRef?: (editor: Editor | null) => void;
  /** Realtime co-editing: content comes from the shared Yjs document instead of `value`. */
  collab?: { provider: CollabProvider; user: { name: string; color: string }; seed?: string };
}

export function RichEditor({
  value,
  onChange,
  onBlur,
  onSubmit,
  placeholder = "Write something, or type '/' for commands",
  editable = true,
  slash = true,
  mentions = true,
  autofocus,
  className,
  compact,
  editorRef,
  collab,
}: RichEditorProps) {
  const cb = useRef({ onChange, onBlur, onSubmit });
  cb.current = { onChange, onBlur, onSubmit };
  // TipTap normalizes stored HTML on load (and some extensions append transactions),
  // so only forward changes once the document differs from what was loaded.
  const baseline = useRef<string | null>(null);
  const touched = useRef(false);

  const extensions = useMemo(
    () => [
      // Yjs keeps its own undo history in collaborative mode.
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, ...(collab ? { history: false } : {}) }),
      ...(collab
        ? [Collaboration.configure({ document: collab.provider.doc }), CollaborationCursor.configure({ provider: collab.provider, user: collab.user })]
        : []),
      Placeholder.configure({ placeholder, showOnlyWhenEditable: true }),
      Link.configure({ openOnClick: !editable, autolink: true, HTMLAttributes: { target: '_blank', rel: 'noreferrer' } }),
      Underline,
      Highlight,
      TaskList,
      TaskItem.configure({ nested: true }),
      Image.configure({ allowBase64: false, HTMLAttributes: { class: 'rich-img' } }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      TextStyle,
      Color,
      Youtube.configure({ nocookie: true, width: 640, height: 360, modestBranding: true }),
      ...(slash ? [SlashCommand] : []),
      ...(mentions
        ? [
            Mention.configure({
              HTMLAttributes: { class: 'mention' },
              renderText: ({ node }) => `@${node.attrs.label ?? node.attrs.id}`,
              renderHTML: ({ options, node }) => [
                'span',
                { ...options.HTMLAttributes, 'data-type': 'mention', 'data-id': node.attrs.id, 'data-label': node.attrs.label },
                `@${node.attrs.label ?? node.attrs.id}`,
              ],
              suggestion: {
                items: ({ query }) => {
                  const wd = getWorkspaceData();
                  const q = query.toLowerCase();
                  const teams = (wd?.groups ?? []).filter((g) => g.handle.includes(q) || g.name.toLowerCase().includes(q)).map((g) => ({ ...g, kind: 'group' as const }));
                  return [...teams.slice(0, 4), ...(wd?.members ?? []).filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8)];
                },
                render: popupRenderer(MentionList),
              },
            }),
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const editor = useEditor({
    extensions,
    content: collab ? undefined : value || '',
    editable,
    autofocus: autofocus ? 'end' : false,
    editorProps: {
      attributes: { class: cn('rich', compact && 'rich-compact', className) },
      // Paste or drop images: upload them and insert at the cursor / drop point.
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (!editable || !files.some((f) => f.type.startsWith('image/')) || !editorInstance.current) return false;
        void insertImages(editorInstance.current, files);
        return true;
      },
      handleDrop: (view, event) => {
        const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
        if (!editable || !files.some((f) => f.type.startsWith('image/')) || !editorInstance.current) return false;
        const pos = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY })?.pos;
        void insertImages(editorInstance.current, files, pos);
        return true;
      },
      handleKeyDown: (_view, event) => {
        if (cb.current.onSubmit && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          cb.current.onSubmit(editorInstance.current?.getHTML() ?? '');
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor }) => {
      // First editor of an empty shared Doc seeds it from the saved HTML.
      if (collab?.seed) editor.commands.setContent(collab.seed);
      baseline.current = editor.getHTML();
      touched.current = false;
    },
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      if (!touched.current) {
        if (html === baseline.current) return;
        // Changes made while the user isn't in the editor are normalization, not edits.
        if (!editor.isFocused) {
          baseline.current = html;
          return;
        }
        touched.current = true;
      }
      cb.current.onChange?.(html);
    },
    onBlur: ({ editor }) => {
      if (touched.current) cb.current.onBlur?.(editor.getHTML());
    },
  });
  const editorInstance = useRef<Editor | null>(null);
  editorInstance.current = editor;

  useEffect(() => {
    editorRef?.(editor);
    return () => editorRef?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // Sync external value changes (e.g. realtime) when the user isn't typing.
  useEffect(() => {
    if (!editor || editor.isFocused || collab) return;
    if ((value || '') !== editor.getHTML() && !(value === '' && editor.isEmpty)) {
      editor.commands.setContent(value || '', false);
      baseline.current = editor.getHTML();
      touched.current = false;
    }
  }, [value, editor]);

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editable, editor]);

  if (!editor) return null;
  // One wrapper element: TipTap's BubbleMenu detaches its own node, so React must only ever
  // remove this wrapper (not the menu) when the editor unmounts inside a parent that stays.
  return (
    <div className="rich-root">
      {editable && (
        <BubbleMenu editor={editor} tippyOptions={{ duration: 120, zIndex: 60 }} className="flex items-center gap-0.5 rounded-lg border border-line bg-surface p-1 shadow-pop">
          <FmtBtn on={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()} icon={<Bold size={14} />} />
          <FmtBtn on={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()} icon={<Italic size={14} />} />
          <FmtBtn on={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()} icon={<UnderlineIcon size={14} />} />
          <FmtBtn on={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()} icon={<Strikethrough size={14} />} />
          <FmtBtn on={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()} icon={<Code size={14} />} />
          <FmtBtn on={editor.isActive('highlight')} onClick={() => editor.chain().focus().toggleHighlight().run()} icon={<Highlighter size={14} />} />
          <ColorBtn editor={editor} />
          <span className="mx-0.5 h-4 w-px bg-line" />
          <FmtBtn on={editor.isActive('heading', { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} icon={<Heading2 size={14} />} />
          <FmtBtn on={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()} icon={<List size={14} />} />
          <FmtBtn on={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()} icon={<ListOrdered size={14} />} />
          <FmtBtn on={editor.isActive('taskList')} onClick={() => editor.chain().focus().toggleTaskList().run()} icon={<CheckSquare size={14} />} />
          <FmtBtn
            on={editor.isActive('link')}
            onClick={() => {
              if (editor.isActive('link')) return editor.chain().focus().unsetLink().run();
              const url = window.prompt('Link URL');
              if (url) editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
            }}
            icon={<Link2 size={14} />}
          />
          {editor.isActive('table') && (
            <>
              <span className="mx-0.5 h-4 w-px bg-line" />
              <TableBtn label="+ Row" onClick={() => editor.chain().focus().addRowAfter().run()} />
              <TableBtn label="+ Col" onClick={() => editor.chain().focus().addColumnAfter().run()} />
              <TableBtn label="− Row" onClick={() => editor.chain().focus().deleteRow().run()} />
              <TableBtn label="− Col" onClick={() => editor.chain().focus().deleteColumn().run()} />
              <TableBtn label="Delete table" onClick={() => editor.chain().focus().deleteTable().run()} />
            </>
          )}
        </BubbleMenu>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}

function FmtBtn({ on, onClick, icon }: { on: boolean; onClick: () => void; icon: React.ReactNode }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn('flex h-7 w-7 items-center justify-center rounded-md', on ? 'bg-primary-soft text-primary' : 'text-fg-muted hover:bg-hover hover:text-fg')}
    >
      {icon}
    </button>
  );
}

const TEXT_COLORS = ['#E44C4C', '#E16B16', '#F8AE00', '#00B884', '#0AB4FF', '#7B68EE', '#FF5C93', '#87909E'];

function ColorBtn({ editor }: { editor: Editor }) {
  const current = editor.getAttributes('textStyle').color as string | undefined;
  return (
    <span className="group/color relative">
      <button type="button" onMouseDown={(e) => e.preventDefault()} className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg" title="Text color">
        <Baseline size={14} style={{ color: current }} />
      </button>
      <span className="absolute top-full left-0 z-10 hidden gap-1 rounded-lg border border-line bg-surface p-1.5 shadow-pop group-hover/color:flex">
        {TEXT_COLORS.map((c) => (
          <button key={c} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().setColor(c).run()} className="h-5 w-5 rounded-full border border-black/10" style={{ background: c }} />
        ))}
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().unsetColor().run()} className="h-5 rounded px-1 text-[11px] text-fg-muted hover:bg-hover">
          Reset
        </button>
      </span>
    </span>
  );
}

function TableBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onClick} className="h-7 rounded-md px-1.5 text-[11px] font-medium text-fg-muted hover:bg-hover hover:text-fg">
      {label}
    </button>
  );
}

/** Read-only HTML renderer for stored rich text. */
export function RichView({ html, className }: { html: string; className?: string }) {
  return <div className={cn('rich', className)} dangerouslySetInnerHTML={{ __html: sanitize(html) }} />;
}

/** Minimal sanitizer: strips scripts, event handlers and javascript: urls. */
export function sanitize(html: string) {
  // YouTube embeds (from the editor) are the only iframes allowed through.
  const keep: string[] = [];
  html = html.replace(/<iframe\b[^>]*\bsrc="https:\/\/www\.youtube(-nocookie)?\.com\/embed\/[\w-]+[^"]*"[^>]*>\s*<\/iframe>/gi, (m) => {
    keep.push(m.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''));
    return `\u0000${keep.length - 1}\u0000`;
  });
  return html
    .replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed)[^>]*\/?>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"')
    .replace(/\u0000(\d+)\u0000/g, (_m, i) => keep[Number(i)] ?? '');
}
