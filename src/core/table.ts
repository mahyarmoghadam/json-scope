import { typeOf } from "./tree";
import type { ValueType } from "./types";

const isRaw = (v: unknown) => JSON.isRawJSON(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && !isRaw(v);

export const isTabular = (v: unknown): boolean => Array.isArray(v) && v.some(isObj);

/**
 * A flattened column's id: its path inside the row, each key after a NUL. A top-level column's id is its key.
 * shortcut: a real top-level key that starts with NUL and holds another NUL reads as a path; switch columns to Seg[] if that appears in real data.
 */
const SEP = "\u0000";
/** A flattened column: a path of at least two keys (a top-level key that merely starts with NUL is a key). */
const isNested = (col: string) => col.startsWith(SEP) && col.indexOf(SEP, 1) > 0;
export const colPath = (col: string): string[] => (isNested(col) ? col.slice(1).split(SEP) : [col]);
/** A column's shown name: `customer.address.city`; nested keys with a dot or quote, or empty, in quotes. */
export const colLabel = (col: string): string =>
  isNested(col) ? colPath(col).map((k) => (k === "" || /[."]/.test(k) ? JSON.stringify(k) : k)).join(".") : col;

interface KeyNode { leaf: boolean; kids: Map<string, KeyNode> }

/**
 * The table's columns: the union of the elements' keys in first-seen order (plus "value" for non-object elements).
 * `flat`: nested objects become columns of their keys at every depth, where the parent key was; arrays and {} stay one
 * column; a key holding an object in some rows and not in others gets its own column too.
 */
export function columnsOf(arr: unknown[], flat = false): string[] {
  const top: KeyNode = { leaf: false, kids: new Map() };
  let hasValue = false;
  const walk = (o: Record<string, unknown>, node: KeyNode, deep: boolean) => {
    for (const k of Object.keys(o)) {
      let kid = node.kids.get(k);
      if (!kid) node.kids.set(k, (kid = { leaf: false, kids: new Map() }));
      const v = o[k];
      if (deep && isObj(v) && Object.keys(v).length) walk(v, kid, deep);
      else kid.leaf = true;
    }
  };
  for (const el of arr) {
    if (isObj(el)) walk(el, top, flat);
    else hasValue = true;
  }
  const out: string[] = [];
  const emit = (node: KeyNode, path: string[]) => {
    for (const [k, kid] of node.kids) {
      const p = [...path, k];
      if (kid.leaf) out.push(p.length === 1 ? k : SEP + p.join(SEP));
      emit(kid, p);
    }
  };
  emit(top, []);
  return hasValue && !top.kids.has("value") ? ["value", ...out] : out;
}

/** Add Row's prefill: every column null, flattened ones nested (a nested path wins over its parent's own column). */
export function rowTemplate(cols: string[]): string {
  type T = { [k: string]: T | null };
  // Null-prototype nodes: keys like "constructor" or "__proto__" from the file are plain keys here.
  const node = (): T => Object.create(null) as T;
  const root = node();
  for (const c of cols) {
    const p = colPath(c);
    let o = root;
    for (const k of p.slice(0, -1)) o = (o[k] ??= node()) as T;
    const last = p[p.length - 1];
    if (!Object.hasOwn(o, last)) o[last] = null;
  }
  const text = (o: T): string => `{${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${v === null ? "null" : text(v)}`).join(", ")}}`;
  return text(root);
}

/** A cell's type, for colouring; "" when the element has no such key. */
export const cellType = (v: unknown): ValueType | "" => (v === undefined ? "" : typeOf(v));

export function cellText(v: unknown): string {
  if (v === undefined) return "";
  const s = typeof v === "string" ? v : isRaw(v) ? (v as { rawJSON: string }).rawJSON : typeof v === "object" ? JSON.stringify(v) : String(v);
  return s.length > 1000 ? s.slice(0, 999) + "…" : s;
}

const toNum = (c: unknown): number => {
  if (isRaw(c)) return Number((c as { rawJSON: string }).rawJSON);
  if (typeof c === "number" || (typeof c === "string" && c.trim() !== "")) return Number(c);
  return NaN;
};

export function parseFilter(text: string): (cell: unknown) => boolean {
  const t = text.trim();
  if (!t) return () => true;
  const m = /^(>=|<=|!=|>|<|=)\s*(.*)$/.exec(t);
  if (!m) { const q = t.toLowerCase(); return (c) => c !== undefined && cellText(c).toLowerCase().includes(q); }
  const [, op, rest] = m;
  const x = rest.trim();
  if (op === "=") return (c) => c !== undefined && cellText(c) === x;
  if (op === "!=") return (c) => c !== undefined && cellText(c) !== x;
  const n = Number(x);
  return (c) => {
    const v = toNum(c);
    if (c === undefined || Number.isNaN(v) || Number.isNaN(n)) return false;
    return op === ">" ? v > n : op === "<" ? v < n : op === ">=" ? v >= n : v <= n;
  };
}

export function cellOf(el: unknown, col: string): unknown {
  if (!isNested(col)) return isObj(el) ? el[col] : col === "value" ? el : undefined;
  let v = el;
  for (const k of colPath(col)) v = isObj(v) && Object.hasOwn(v, k) ? v[k] : undefined;
  return v;
}

const isNum = (v: unknown) => typeof v === "number" || isRaw(v);

type Sort = { col: string; dir: 1 | -1 } | null;

/** The order the table sorts by, over element indexes (equal cells: 0; tableView keeps them in index order). */
export function compareRows(arr: unknown[], col: string, dir: 1 | -1): (a: number, b: number) => number {
  return (a, b) => {
    const x = cellOf(arr[a], col), y = cellOf(arr[b], col);
    // undefined last regardless of dir.
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    const nx = isNum(x), ny = isNum(y);
    const c = nx && ny ? toNum(x) - toNum(y) : nx !== ny ? (nx ? -1 : 1) : cellText(x).localeCompare(cellText(y));
    return c * dir;
  };
}

const filtersOf = (cols: string[], filters: Record<string, string>) =>
  Object.entries(filters).filter(([c]) => cols.includes(c)).map(([c, t]) => [c, parseFilter(t)] as const);

export function tableView(arr: unknown[], cols: string[], sort: Sort, filters: Record<string, string>): number[] {
  const fs = filtersOf(cols, filters);
  const idx: number[] = [];
  for (let i = 0; i < arr.length; i++) if (fs.every(([c, f]) => f(cellOf(arr[i], c)))) idx.push(i);
  if (!sort) return idx;
  // Array.prototype.sort is stable.
  return idx.sort(compareRows(arr, sort.col, sort.dir));
}

/*
 * A table view (`idx`: element indexes in display order) kept up to date after one element changed, without sorting
 * again: the same order tableView gives (sort order, then element index).
 */

/** Element `i` was removed: it leaves the view, later elements' indexes go down by one. Changes `idx` in place. */
export function viewRemove(idx: number[], i: number): number[] {
  let w = 0;
  for (let r = 0; r < idx.length; r++) { const j = idx[r]; if (j !== i) idx[w++] = j > i ? j - 1 : j; }
  idx.length = w;
  return idx;
}

/** Element `i` was inserted (arr has it; changes `idx` in place): later indexes go up by one, and it is placed if it passes the filters (at: its position, -1 if filtered out). */
export function viewInsert(idx: number[], i: number, arr: unknown[], cols: string[], sort: Sort, filters: Record<string, string>): { idx: number[]; at: number } {
  for (let r = 0; r < idx.length; r++) if (idx[r] >= i) idx[r]++;
  return place(idx, i, arr, cols, sort, filters);
}

/** Element `i` changed: placed again by the sort and filters (changes `idx` in place). */
export function viewUpdate(idx: number[], i: number, arr: unknown[], cols: string[], sort: Sort, filters: Record<string, string>): { idx: number[]; at: number } {
  const was = idx.indexOf(i);
  if (was >= 0) idx.splice(was, 1);
  return place(idx, i, arr, cols, sort, filters);
}

function place(idx: number[], i: number, arr: unknown[], cols: string[], sort: Sort, filters: Record<string, string>): { idx: number[]; at: number } {
  if (!filtersOf(cols, filters).every(([c, f]) => f(cellOf(arr[i], c)))) return { idx, at: -1 };
  const cmp = sort ? compareRows(arr, sort.col, sort.dir) : () => 0;
  let lo = 0, hi = idx.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1, c = cmp(idx[mid], i) || idx[mid] - i;
    if (c < 0) lo = mid + 1; else hi = mid;
  }
  idx.splice(lo, 0, i);
  return { idx, at: lo };
}
