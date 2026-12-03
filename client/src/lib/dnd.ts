/*
 * Shared drag & drop helpers for the Board and List views (dnd-kit).
 *
 * How a drag works: the gap for the dragged card always opens right under the pointer. Inside a
 * column the other cards slide out of the way with GPU transforms (no DOM re-ordering, so no layout
 * work while dragging). Only when the card enters another column is it inserted into that column's
 * list; the cards there and in the column it left glide to their new places (FLIP). Only cards that
 * actually move get a transform, and card contents are memoized, so pointer moves stay cheap.
 */
import type React from 'react';
import { closestCorners, pointerWithin, type CollisionDetection, type DraggableSyntheticListeners } from '@dnd-kit/core';
import { defaultAnimateLayoutChanges, type AnimateLayoutChanges } from '@dnd-kit/sortable';
import type { Transform } from '@dnd-kit/utilities';

/**
 * Collision detection for cards inside containers (Board columns, List groups): the card under the
 * pointer wins — anywhere on it — then the nearest card of the container the pointer is in (or the
 * empty container itself), then whatever is nearest.
 */
export function cardsFirst(isContainer: (id: string) => boolean, cardsIn: (containerId: string) => string[]): CollisionDetection {
  return (args) => {
    const within = pointerWithin(args);
    const card = within.find((c) => !isContainer(String(c.id)));
    if (card) return [card];
    const box = within.find((c) => isContainer(String(c.id)));
    if (box) {
      const ids = new Set(cardsIn(String(box.id)));
      const near = ids.size ? closestCorners({ ...args, droppableContainers: args.droppableContainers.filter((d) => ids.has(String(d.id))) }) : [];
      return near.length ? [near[0]] : [box];
    }
    return closestCorners(args).slice(0, 1);
  };
}

/**
 * Where the dragged card goes when it enters another column: in place of the card under the pointer
 * (that card moves down, so the gap opens right under the pointer), or at the end of an empty column.
 */
export function entryIndex(overId: string, activeId: string, items: string[], overIsContainer: boolean) {
  const list = items.filter((x) => x !== activeId);
  if (overIsContainer) return list.length;
  const i = list.indexOf(overId);
  return i < 0 ? list.length : i;
}

/**
 * CSS for a sliding card — only for cards that actually move. Giving every card a transform (even
 * `translate3d(0,0,0)`) puts each one on its own GPU layer, and re-layering hundreds of layers on
 * every frame is what made dragging stutter.
 */
export const slideCss = (t: Transform | null) => (t && (t.x || t.y) ? `translate3d(${Math.round(t.x)}px, ${Math.round(t.y)}px, 0)` : undefined);

/** Short, decelerating slide for cards making room. */
export const smoothTransition = { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' };

/** Animate cards whose place changes while sorting (e.g. when the dragged card enters or leaves their column). */
export const animateMoves: AnimateLayoutChanges = (args) => defaultAnimateLayoutChanges({ ...args, wasDragging: true });

/**
 * Make a whole card/row the drag handle without hijacking what's inside it: presses in text fields,
 * and in popovers rendered through portals (their React events bubble up to the card), don't start a drag.
 */
export function wholeCardListeners(listeners: DraggableSyntheticListeners): DraggableSyntheticListeners {
  if (!listeners?.onPointerDown) return listeners;
  const start = listeners.onPointerDown;
  return {
    ...listeners,
    onPointerDown: (e: React.PointerEvent) => {
      const target = e.target as Element;
      if (!(e.currentTarget as Element).contains(target)) return;
      if (target.closest('input, textarea, select, [contenteditable="true"], [data-no-drag]')) return;
      start(e);
    },
  };
}

let lastDrop = 0;
/** Call when a drag ends or is cancelled. */
export const markDrop = () => {
  lastDrop = Date.now();
};
/** True right after a drop — the click that follows releasing the mouse must not open the task. */
export const justDropped = () => Date.now() - lastDrop < 300;
