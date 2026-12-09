import type { Row } from "../core/types";

export const ROW_H = 22;

export function visibleRange(scrollTop: number, viewportH: number, total: number, rowH = ROW_H, overscan = 10): { start: number; end: number } {
  const end = Math.min(total, Math.ceil((scrollTop + viewportH) / rowH) + overscan);
  return { start: Math.min(end, Math.max(0, Math.floor(scrollTop / rowH) - overscan)), end };
}

export type KeyAction = "up" | "down" | "pageUp" | "pageDown" | "home" | "end" | "expand" | "collapse" | "parent" | "child" | "toggle" | "deep" | "copy";

const MOVES: Record<string, KeyAction> = { ArrowUp: "up", ArrowDown: "down", PageUp: "pageUp", PageDown: "pageDown", Home: "home", End: "end", "Mod+c": "copy" };

/** Target index of a movement action in a flat list, or null for any other action. */
export function moveIndex(a: KeyAction, sel: number, page: number, total: number): number | null {
  const to: Partial<Record<KeyAction, number>> = { up: sel - 1, down: sel + 1, pageUp: sel - page, pageDown: sel + page, home: 0, end: total - 1 };
  const i = to[a];
  return i === undefined || total <= 0 ? null : Math.max(0, Math.min(total - 1, i));
}

/** `key` is KeyboardEvent.key, prefixed "Mod+" (and lower-cased) when Ctrl/Cmd is held. */
export function keyAction(key: string, row: Row | undefined): KeyAction | null {
  if (MOVES[key]) return MOVES[key];
  if (!row) return null;
  const open = row.childCount > 0 && row.expanded;
  switch (key) {
    case "ArrowRight": return row.childCount > 0 ? (row.expanded ? "child" : "expand") : null;
    case "ArrowLeft": return open ? "collapse" : "parent";
    case "Enter": return row.childCount > 0 ? "toggle" : null;
    case "*": return row.childCount > 0 ? "deep" : null;
  }
  return null;
}
