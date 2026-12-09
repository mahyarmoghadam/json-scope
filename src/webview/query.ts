import type { HitList, Shown, Stats } from "../core/types";

const MB = 1024 * 1024;
const fmt = (n: number) => n.toLocaleString("en-US");

export function countText(h: HitList): string {
  if (h.capped) return `Showing first ${fmt(h.items.length)} of ${fmt(h.total)} matches`;
  return h.total === 0 ? "No matches" : `${h.total} ${h.total === 1 ? "match" : "matches"}`;
}

export const statsText = (s: Stats): string => `${(s.bytes / MB).toFixed(1)} MB · ${fmt(s.nodes)} nodes · ${Math.round(s.parseMs)} ms`;

/** The pattern a search or regex query matched with (case-insensitive, as in core/search); JSONPath has none. */
export function matchPattern(mode: string, q: string): RegExp | null {
  if (!q || mode === "jsonpath") return null;
  try { return new RegExp(mode === "regex" ? q : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"); } catch { return null; }
}

/** `text` split into plain and matched parts, for highlighting; empty matches are skipped. */
export function matchParts(text: string, re: RegExp | null): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  if (re) for (const m of text.matchAll(re)) {
    if (!m[0]) continue;
    if (m.index! > at) out.push({ text: text.slice(at, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    at = m.index! + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

type Keys = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "keyCode">;
// By key code, as VS Code's webview does: `key` is "я" or "ظ" for Ctrl+Z on Russian or Persian layouts.
/** Ctrl/Cmd+Z or Ctrl/Cmd+Y (with or without Shift): undo or redo. */
export const isUndoRedoKey = (e: Keys): boolean => (e.ctrlKey || e.metaKey) && (e.keyCode === 90 || e.keyCode === 89);
/** Ctrl/Cmd+S. */
export const isSaveKey = (e: Keys): boolean => (e.ctrlKey || e.metaKey) && e.keyCode === 83;

const plural = (n: number, one: string) => `${fmt(n)} ${n === 1 ? one : `${one}s`}`;

/** Value panel header, e.g. "string · JSON · 2,481 chars", "array · 1,200 items · first 100 rows". */
export function panelMeta(s: Shown, mode: "table" | "json"): string {
  const t = mode === "table" ? s.table : null;
  return [
    s.type, s.embedded && "JSON",
    s.length !== null && plural(s.length, "char"),
    s.count !== null && plural(s.count, s.type === "array" ? "item" : "key"),
    t ? t.rows.length < t.total && `first ${fmt(t.rows.length)} rows` : s.truncated && `showing first ${fmt(s.text.length)} chars`,
  ].filter(Boolean).join(" · ");
}

export type JsonToken = { text: string; cls?: "key" | "t-string" | "t-number" | "t-boolean" };

/** Pretty-printed JSON split for colouring; text cut mid-token (a truncated value) just stays uncoloured. */
export function jsonTokens(text: string): JsonToken[] {
  const out: JsonToken[] = [];
  const re = /("(?:[^"\\\n]|\\.)*")(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;
  let last = 0;
  for (let m; (m = re.exec(text)); last = re.lastIndex) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    if (m[1] !== undefined) {
      out.push({ text: m[1], cls: m[2] ? "key" : "t-string" });
      if (m[2]) out.push({ text: m[2] });
    } else out.push({ text: m[0], cls: /^[-\d]/.test(m[0]) ? "t-number" : "t-boolean" });
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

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
