/*
 * Shared drag & drop helpers for the Board and List views (dnd-kit).
 */
import type React from 'react';
import { MeasuringStrategy, closestCorners, pointerWithin, type CollisionDetection, type DragMoveEvent, type DraggableSyntheticListeners } from '@dnd-kit/core';
import type { SortingStrategy } from '@dnd-kit/sortable';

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

/** Is the pointer in the lower half of `rect`? (Decides "before" or "after" a card.) */
export function pointerBelow(e: { activatorEvent: Event | null; delta: { y: number } }, rect: { top: number; height: number }) {
  const start = e.activatorEvent as PointerEvent | null;
  return (start?.clientY ?? 0) + e.delta.y > rect.top + rect.height / 2;
}

/**
 * Cards don't slide around on their own: the list is re-ordered from the pointer position
 * (see `dropSpot`), so what you see while dragging is exactly where the card lands.
 */
export const staticStrategy: SortingStrategy = () => null;
/** Re-measure drop targets continuously, since the lists change while dragging. */
export const measureAlways = { droppable: { strategy: MeasuringStrategy.Always } };

/**
 * Where the dragged card goes: before the card under the pointer when the pointer is on its upper
 * half, after it on the lower half, at the end of an empty container. null = no change.
 */
export function dropSpot(
  e: DragMoveEvent,
  activeId: string,
  opts: { isContainer: (id: string) => boolean; containerKey: (id: string) => string; containerOf: (id: string) => string | undefined; itemsOf: (key: string) => string[] },
): { col: string; index: number } | null {
  const over = e.over;
  if (!over) return null;
  const o = String(over.id);
  if (o === activeId) return null;
  const col = opts.isContainer(o) ? opts.containerKey(o) : opts.containerOf(o);
  if (!col) return null;
  const list = opts.itemsOf(col).filter((x) => x !== activeId);
  if (opts.isContainer(o)) return { col, index: list.length };
  const i = list.indexOf(o);
  if (i < 0) return null;
  return { col, index: i + (pointerBelow(e, over.rect) ? 1 : 0) };
}

/** A list with `id` taken out of `from` and put into `to` at `index` (same list allowed). */
export function placeInto(from: string[], to: string[], id: string, index: number, sameList: boolean) {
  const target = (sameList ? from : to).filter((x) => x !== id);
  target.splice(Math.max(0, Math.min(index, target.length)), 0, id);
  return target;
}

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
