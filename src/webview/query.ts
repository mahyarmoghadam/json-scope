import type { HitList, Stats } from "../core/types";

const MB = 1024 * 1024;
const fmt = (n: number) => n.toLocaleString("en-US");

export function countText(h: HitList): string {
  if (h.capped) return `Showing first ${fmt(h.items.length)} of ${fmt(h.total)} matches`;
  return h.total === 0 ? "No matches" : `${h.total} ${h.total === 1 ? "match" : "matches"}`;
}

export const statsText = (s: Stats): string => `${(s.bytes / MB).toFixed(1)} MB · ${fmt(s.nodes)} nodes · ${Math.round(s.parseMs)} ms`;

export type Sort = { col: string; dir: 1 | -1 } | null;

/** Clicking a column header: asc → desc → none; another column starts at asc. */
export function nextSort(cur: Sort, col: string): Sort {
  if (cur?.col !== col) return { col, dir: 1 };
  return cur.dir === 1 ? { col, dir: -1 } : null;
}

export const ariaSort = (s: Sort, col: string): "ascending" | "descending" | "none" =>
  s?.col !== col ? "none" : s.dir === 1 ? "ascending" : "descending";

export const clampWidth = (w: number): number => Math.round(Math.min(2000, Math.max(40, w)));

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): ((...a: A) => void) & { cancel(): void } {
  let t: ReturnType<typeof setTimeout> | undefined;
  const d = (...a: A) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  return Object.assign(d, { cancel: () => clearTimeout(t) });
}

/** A JSONL line that failed to parse is stored as {invalid, line, raw, error}; returns its error, or null. */
export function invalidLineError(columns: string[], cells: string[]): string | null {
  const inv = columns.indexOf("invalid"), err = columns.indexOf("error");
  return inv >= 0 && err >= 0 && columns.includes("raw") && cells[inv] === "true" ? cells[err] : null;
}
