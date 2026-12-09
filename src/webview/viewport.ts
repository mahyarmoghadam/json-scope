import { useEffect, useRef, useState } from "preact/hooks";
import { ROW_H, visibleRange } from "./virtual";

/** A focused list row carries data-index; a filter input or button inside the list does not. */
const onRowOrList = (el: HTMLElement) => document.activeElement === el || (el.contains(document.activeElement) && (document.activeElement as HTMLElement).dataset.index !== undefined);

/**
 * Shared scrolling for the virtual lists (tree, results, table): the visible window of fixed 22 px rows,
 * keeping the selected row in view, and roving focus. `head` is the height of sticky rows above the body.
 */
export function useViewport(count: number, sel: number, head = 0) {
  const ref = useRef<HTMLDivElement>(null);
  /** Set by keyboard moves: pull focus to the selected row once it is rendered. */
  const focusPending = useRef(false);
  const raf = useRef(0);
  const live = useRef({ count, sel });
  live.current = { count, sel };
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    // Shown after its predecessor unmounted (e.g. a result was revealed): take the keyboard focus it lost.
    if (document.activeElement === document.body) el.focus({ preventScroll: true });
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); };
  }, []);

  // Keep the selected row in view when the selection moves (keyboard, reveal).
  useEffect(() => {
    const el = ref.current!, y = head + sel * ROW_H;
    if (y - head < el.scrollTop) el.scrollTop = y - head;
    else if (y + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_H - el.clientHeight;
    setTop(el.scrollTop);
  }, [sel]);

  // Roving focus: move DOM focus to the selected row once it is rendered, if the list has focus.
  useEffect(() => {
    const el = ref.current!, row = el.querySelector<HTMLElement>(`[data-index="${sel}"]`);
    if (row && (focusPending.current || onRowOrList(el)) && document.activeElement !== row) row.focus({ preventScroll: true });
    if (row) focusPending.current = false;
  });

  const onScroll = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const el = ref.current;
      if (!el) return;
      const { count, sel } = live.current, r = visibleRange(Math.max(0, el.scrollTop - head), el.clientHeight, count);
      // The focused row is about to unmount: park focus on the list so the keyboard keeps working.
      if ((sel < r.start || sel >= r.end) && onRowOrList(el)) el.focus({ preventScroll: true });
      setTop(el.scrollTop);
    });
  };

  const { start, end } = visibleRange(Math.max(0, top - head), height, count);
  /** Rows per PageUp/PageDown. */
  const page = Math.max(1, Math.floor((height - head) / ROW_H) - 1);
  return { ref, focusPending, onScroll, start, end, page };
}
