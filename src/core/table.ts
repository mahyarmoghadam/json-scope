import { typeOf } from "./tree";
import type { ValueType } from "./types";

const isRaw = (v: unknown) => JSON.isRawJSON(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && !isRaw(v);

export const isTabular = (v: unknown): boolean => Array.isArray(v) && v.some(isObj);

export function columnsOf(arr: unknown[]): string[] {
  const keys = new Set<string>();
  let hasValue = false;
  for (const el of arr) {
    if (isObj(el)) for (const k of Object.keys(el)) keys.add(k);
    else hasValue = true;
  }
  return hasValue && !keys.has("value") ? ["value", ...keys] : [...keys];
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

export const cellOf = (el: unknown, col: string): unknown => (isObj(el) ? el[col] : col === "value" ? el : undefined);

const isNum = (v: unknown) => typeof v === "number" || isRaw(v);

export function tableView(arr: unknown[], cols: string[], sort: { col: string; dir: 1 | -1 } | null, filters: Record<string, string>): number[] {
  const fs = Object.entries(filters).filter(([c]) => cols.includes(c)).map(([c, t]) => [c, parseFilter(t)] as const);
  const idx: number[] = [];
  for (let i = 0; i < arr.length; i++) if (fs.every(([c, f]) => f(cellOf(arr[i], c)))) idx.push(i);
  if (!sort) return idx;
  const { col, dir } = sort;
  // Array.prototype.sort is stable; undefined last regardless of dir.
  return idx.sort((a, b) => {
    const x = cellOf(arr[a], col), y = cellOf(arr[b], col);
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    const nx = isNum(x), ny = isNum(y);
    const c = nx && ny ? toNum(x) - toNum(y) : nx !== ny ? (nx ? -1 : 1) : cellText(x).localeCompare(cellText(y));
    return c * dir;
  });
}
