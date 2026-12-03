import { pickImage, isYoutube } from './media';
import { toast } from 'sonner';
import { forwardRef, useEffect, useImperativeHandle, useState, type ReactNode } from 'react';
import { Extension, type Editor, type Range } from '@tiptap/core';
import { ReactRenderer } from '@tiptap/react';
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion';
import { CheckSquare, Code2, Heading1, Heading2, Heading3, List, ListOrdered, Minus, Quote, Type, Image as ImageIcon, Table as TableIcon, Youtube } from 'lucide-react';
import type { Member, UserGroup } from '../../lib/types';
import { cn } from '../../lib/utils';
import { Avatar } from '../ui/Avatar';

/* --------------------------- Shared popup renderer --------------------------- */

export interface SuggestionListHandle {
  onKeyDown: (p: SuggestionKeyDownProps) => boolean;
}

export function popupRenderer(Component: any) {
  return () => {
    let renderer: ReactRenderer<SuggestionListHandle> | null = null;
    let popup: HTMLDivElement | null = null;
    const place = (rect?: DOMRect | null) => {
      if (!popup || !rect) return;
      const h = popup.offsetHeight || 280;
      const below = rect.bottom + 6 + h < window.innerHeight;
      popup.style.left = `${Math.min(rect.left, window.innerWidth - 300)}px`;
      popup.style.top = below ? `${rect.bottom + 6}px` : `${Math.max(8, rect.top - h - 6)}px`;
    };
    return {
      onStart: (props: SuggestionProps) => {
        renderer = new ReactRenderer(Component, { props, editor: props.editor });
        popup = document.createElement('div');
        popup.setAttribute('data-suggestion', '');
        popup.style.position = 'fixed';
        popup.style.zIndex = '80';
        popup.appendChild(renderer.element);
        document.body.appendChild(popup);
        requestAnimationFrame(() => place(props.clientRect?.()));
      },
      onUpdate: (props: SuggestionProps) => {
        renderer?.updateProps(props);
        place(props.clientRect?.());
      },
      onKeyDown: (props: SuggestionKeyDownProps) => {
        if (props.event.key === 'Escape') {
          popup?.remove();
          popup = null;
          return true;
        }
        return renderer?.ref?.onKeyDown(props) ?? false;
      },
      onExit: () => {
        popup?.remove();
        renderer?.destroy();
        popup = null;
        renderer = null;
      },
    };
  };
}

function useListNav<T>(items: T[], select: (item: T) => void, ref: React.Ref<SuggestionListHandle>) {
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [items]);
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (!items.length) return false;
      if (event.key === 'ArrowDown') {
        setIndex((i) => (i + 1) % items.length);
        return true;
      }
      if (event.key === 'ArrowUp') {
        setIndex((i) => (i - 1 + items.length) % items.length);
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        select(items[index]);
        return true;
      }
      return false;
    },
  }));
  return [index, setIndex] as const;
}

/* ----------------------------- Slash commands ----------------------------- */

interface SlashItem {
  title: string;
  hint: string;
  icon: ReactNode;
  run: (editor: Editor, range: Range) => void;
}

const SLASH_ITEMS: SlashItem[] = [
  { title: 'Text', hint: 'Plain paragraph', icon: <Type size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run() },
  { title: 'Heading 1', hint: 'Large section heading', icon: <Heading1 size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run() },
  { title: 'Heading 2', hint: 'Medium heading', icon: <Heading2 size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run() },
  { title: 'Heading 3', hint: 'Small heading', icon: <Heading3 size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run() },
  { title: 'Bulleted list', hint: 'Simple bullet list', icon: <List size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run() },
  { title: 'Numbered list', hint: 'Ordered list', icon: <ListOrdered size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run() },
  { title: 'Checklist', hint: 'Track to-dos', icon: <CheckSquare size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run() },
  { title: 'Quote', hint: 'Capture a quote', icon: <Quote size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).toggleBlockquote().run() },
  { title: 'Code block', hint: 'Code snippet', icon: <Code2 size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).toggleCodeBlock().run() },
  { title: 'Divider', hint: 'Horizontal line', icon: <Minus size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run() },
  { title: 'Image', hint: 'Upload a picture', icon: <ImageIcon size={15} />, run: (e, r) => (e.chain().focus().deleteRange(r).run(), pickImage(e)) },
  { title: 'Table', hint: '3 × 3 table', icon: <TableIcon size={15} />, run: (e, r) => e.chain().focus().deleteRange(r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  {
    title: 'YouTube video',
    hint: 'Embed a video',
    icon: <Youtube size={15} />,
    run: (e, r) => {
      e.chain().focus().deleteRange(r).run();
      const url = window.prompt('YouTube link');
      if (url && isYoutube(url)) e.chain().focus().setYoutubeVideo({ src: url.trim() }).run();
      else if (url) toast.error('That doesn’t look like a YouTube link');
    },
  },
];

const SlashList = forwardRef<SuggestionListHandle, SuggestionProps<SlashItem>>(function SlashList(props, ref) {
  const select = (item: SlashItem) => props.command(item);
  const [index, setIndex] = useListNav(props.items, select, ref);
  if (!props.items.length) return null;
  return (
    <div className="menu w-[260px] max-h-[320px]">
      <div className="menu-label">Blocks</div>
      {props.items.map((item, i) => (
        <button
          key={item.title}
          className="menu-item"
          data-active={i === index || undefined}
          onMouseEnter={() => setIndex(i)}
          onClick={() => select(item)}
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-subtle text-fg-muted">{item.icon}</span>
          <span className="flex flex-col">
            <span className="text-[13px]">{item.title}</span>
            <span className="text-[11px] text-fg-faint">{item.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
});

export const SlashCommand = Extension.create({
  name: 'slashCommand',
  addProseMirrorPlugins() {
    return [
      Suggestion<SlashItem>({
        editor: this.editor,
        char: '/',
        startOfLine: false,
        items: ({ query }) => SLASH_ITEMS.filter((i) => i.title.toLowerCase().includes(query.toLowerCase())),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: popupRenderer(SlashList),
      }),
    ];
  },
});

/* ----------------------------- Mentions ----------------------------- */

type MentionItem = Member | (UserGroup & { kind: 'group' });
const isGroup = (m: MentionItem): m is UserGroup & { kind: 'group' } => (m as { kind?: string }).kind === 'group';

export const MentionList = forwardRef<SuggestionListHandle, SuggestionProps<MentionItem>>(function MentionList(props, ref) {
  // A team mention is stored as "group:<id>" and notifies all its members.
  const select = (m: MentionItem) => props.command((isGroup(m) ? { id: `group:${m.id}`, label: m.handle } : { id: m.id, label: m.name }) as any);
  const [index, setIndex] = useListNav(props.items, select, ref);
  return (
    <div className="menu w-[240px] max-h-[280px]">
      <div className="menu-label">People & teams</div>
      {props.items.length ? (
        props.items.map((m, i) => (
          <button
            key={m.id}
            className={cn('menu-item')}
            data-active={i === index || undefined}
            onMouseEnter={() => setIndex(i)}
            onClick={() => select(m)}
          >
            {isGroup(m) ? (
              <>
                <span className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-bold text-white" style={{ background: m.color }}>
                  {m.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="flex-1 truncate">@{m.handle}</span>
                <span className="text-[11px] text-fg-faint">{m.memberIds.length} people</span>
              </>
            ) : (
              <>
                <Avatar user={m} size="sm" tooltip={false} />
                <span className="flex-1 truncate">{m.name}</span>
              </>
            )}
          </button>
        ))
      ) : (
        <div className="px-2 py-2 text-xs text-fg-faint">No matches</div>
      )}
    </div>
  );
});
