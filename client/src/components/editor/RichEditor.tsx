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
import { Bold, Code, Highlighter, Italic, Link2, List, ListOrdered, Strikethrough, Underline as UnderlineIcon, CheckSquare, Heading2 } from 'lucide-react';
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
}: RichEditorProps) {
  const cb = useRef({ onChange, onBlur, onSubmit });
  cb.current = { onChange, onBlur, onSubmit };
  // TipTap normalizes stored HTML on load (and some extensions append transactions),
  // so only forward changes once the document differs from what was loaded.
  const baseline = useRef<string | null>(null);
  const touched = useRef(false);

  const extensions = useMemo(
    () => [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Placeholder.configure({ placeholder, showOnlyWhenEditable: true }),
      Link.configure({ openOnClick: !editable, autolink: true, HTMLAttributes: { target: '_blank', rel: 'noreferrer' } }),
      Underline,
      Highlight,
      TaskList,
      TaskItem.configure({ nested: true }),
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
                items: ({ query }) =>
                  (getWorkspaceData()?.members ?? []).filter((m) => m.name.toLowerCase().includes(query.toLowerCase())).slice(0, 8),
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
    content: value || '',
    editable,
    autofocus: autofocus ? 'end' : false,
    editorProps: {
      attributes: { class: cn('rich', compact && 'rich-compact', className) },
      handleKeyDown: (_view, event) => {
        if (cb.current.onSubmit && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          cb.current.onSubmit(editorInstance.current?.getHTML() ?? '');
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor }) => {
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
    if (!editor || editor.isFocused) return;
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
  return (
    <>
      {editable && (
        <BubbleMenu editor={editor} tippyOptions={{ duration: 120, zIndex: 60 }} className="flex items-center gap-0.5 rounded-lg border border-line bg-surface p-1 shadow-pop">
          <FmtBtn on={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()} icon={<Bold size={14} />} />
          <FmtBtn on={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()} icon={<Italic size={14} />} />
          <FmtBtn on={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()} icon={<UnderlineIcon size={14} />} />
          <FmtBtn on={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()} icon={<Strikethrough size={14} />} />
          <FmtBtn on={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()} icon={<Code size={14} />} />
          <FmtBtn on={editor.isActive('highlight')} onClick={() => editor.chain().focus().toggleHighlight().run()} icon={<Highlighter size={14} />} />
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
        </BubbleMenu>
      )}
      <EditorContent editor={editor} />
    </>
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

/** Read-only HTML renderer for stored rich text. */
export function RichView({ html, className }: { html: string; className?: string }) {
  return <div className={cn('rich', className)} dangerouslySetInnerHTML={{ __html: sanitize(html) }} />;
}

/** Minimal sanitizer: strips scripts, event handlers and javascript: urls. */
export function sanitize(html: string) {
  return html
    .replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed)[^>]*\/?>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
}
