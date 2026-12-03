import { useEffect, useRef, useState } from 'react';

/**
 * Render long lists in slices: the first `step` items, then `step` more whenever the end of the list
 * scrolls near its scroll container (marked with `data-scroll`). Keeps drag & drop smooth on columns
 * with hundreds of tasks — only what you can reach gets re-rendered while dragging.
 */
export function useIncremental(total: number, step = 50) {
  const [count, setCount] = useState(step);
  const sentinel = useRef<HTMLDivElement>(null);
  const more = count < total;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return;
    const root = el.parentElement?.closest('[data-scroll]') ?? null;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setCount((c) => c + step), { root, rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, count, step]);
  return { count, more, sentinel };
}
