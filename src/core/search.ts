import { opPath, shiftPath, type TreeOp } from "./ops";
import { invalidLines } from "./parse";
import { formatJsonPath } from "./path";
import { preview, typeOf } from "./tree";
import type { Hit, HitList, InvalidLine, Seg } from "./types";

type Test = (s: string) => boolean;

function matcher(query: string, opts: { regex?: boolean }): Test {
  if (opts.regex) {
    const re = new RegExp(query, "i"); // a bad pattern throws "Invalid regular expression: …"
    return (s) => re.test(s);
  }
  const q = query.toLowerCase();
  return (s) => s.toLowerCase().includes(q);
}

/** Big ints and invalid JSONL lines are leaves matched by their source text; null for a container. */
function leafText(v: unknown): string | null {
  const obj = typeof v === "object" && v !== null;
  return obj && JSON.isRawJSON(v) ? (v as { rawJSON: string }).rawJSON
    : obj && invalidLines.has(v) ? (v as InvalidLine).raw
    : obj ? null : String(v);
}

const matches = (v: unknown, key: Seg | null, test: Test) => (typeof key === "string" && test(key)) || ((t) => t !== null && test(t))(leafText(v));

const hitOf = (v: unknown, path: Seg[]): Hit =>
  ({ path, pathText: formatJsonPath(path), key: path.length ? path[path.length - 1] : null, snippet: preview(v), type: typeOf(v) });

interface Frame { c: Record<Seg, unknown>; keys: string[] | null; i: number; n: number }
const frameOf = (v: unknown): Frame => {
  const keys = Array.isArray(v) ? null : Object.keys(v as object);
  return { c: v as Record<Seg, unknown>, keys, i: 0, n: keys ? keys.length : (v as unknown[]).length };
};

/**
 * Adds the matches in `v` (at `base`), in document order, to `out`: all to `total`, the first `limit` to `items`.
 * One path is kept up to date while walking (a copy only for a listed hit): no array per value on large trees.
 */
function searchFrom(v: unknown, base: Seg[], test: Test, limit: number, out: HitList): void {
  const path = base.slice();
  const hit = (x: unknown) => { out.total++; if (out.items.length < limit) out.items.push(hitOf(x, path.slice())); };
  if (matches(v, path.length ? path[path.length - 1] : null, test)) hit(v);
  if (leafText(v) !== null) return;
  const stack = [frameOf(v)];
  while (stack.length) {
    const f = stack[stack.length - 1];
    if (f.i === f.n) { stack.pop(); if (stack.length) path.pop(); continue; }
    const i = f.i++, seg: Seg = f.keys ? f.keys[i] : i, x = f.c[seg];
    path.push(seg);
    if (matches(x, seg, test)) hit(x);
    if (leafText(x) === null) stack.push(frameOf(x)); else path.pop();
  }
}

export function search(root: unknown, query: string, opts: { regex?: boolean; limit?: number }): HitList {
  const out: HitList = { items: [], total: 0, capped: false };
  if (!query) return out;
  searchFrom(root, [], matcher(query, opts), opts.limit ?? 1000, out);
  out.capped = out.total > out.items.length;
  return out;
}

/** What changed: a structural operation (`value`: the node removed, inserted or renamed), or a value edit. */
export type HitChange = { op: TreeOp; value: unknown } | { k: "set"; path: Seg[]; old: unknown; value: unknown };

const startsWith = (path: Seg[], prefix: Seg[]) => prefix.length <= path.length && prefix.every((s, i) => s === path[i]);
const valueAt = (root: unknown, path: Seg[]): unknown => path.reduce<unknown>((v, s) => (v as Record<Seg, unknown>)[s], root);

/** Pre-order position of two paths in `root` (negative: a first). */
function docOrder(root: unknown, a: Seg[], b: Seg[]): number {
  for (let d = 0; d < Math.min(a.length, b.length); d++) {
    if (a[d] === b[d]) continue;
    const c = valueAt(root, a.slice(0, d));
    if (Array.isArray(c)) return (a[d] as number) - (b[d] as number);
    const keys = Object.keys(c as object);
    return keys.indexOf(a[d] as string) - keys.indexOf(b[d] as string);
  }
  return a.length - b.length;
}

/**
 * The results of a text search (plain or regex) after one change, without searching again: hits under a removed node
 * go, later array indexes in paths shift, a renamed key is tested again, only a new node is searched. Equal to a fresh
 * search, except that a capped list may come up short after a removal (the next hidden hits are not known).
 */
export function updateHits(hits: HitList, change: HitChange, root: unknown, query: string, opts: { regex?: boolean; limit?: number }): HitList {
  const limit = opts.limit ?? 1000, test = matcher(query, opts);
  let items = hits.items, total = hits.total;
  const count = (v: unknown, path: Seg[]) => { const o: HitList = { items: [], total: 0, capped: false }; searchFrom(v, path, test, 0, o); return o.total; };
  // Every match listed (not capped): the ones under `path` are the listed ones, no need to walk its values.
  const remove = (path: Seg[], v: unknown) => {
    const kept = items.filter((h) => !startsWith(h.path, path));
    total -= hits.total === hits.items.length ? items.length - kept.length : count(v, path);
    items = kept;
  };
  const add = (found: Hit[], n: number, at: Seg[]) => {
    // Matches not shown come after the last shown one: new hits after it would have to go among them, so they are only counted.
    const hidden = total > items.length;
    total += n;
    let lo = 0, hi = items.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (docOrder(root, items[mid].path, at) < 0) lo = mid + 1; else hi = mid; }
    if (lo === items.length && hidden) return;
    items = [...items.slice(0, lo), ...found, ...items.slice(lo)].slice(0, Math.max(limit, items.length));
    if (items.length > limit) items = items.slice(0, limit);
  };
  const addTree = (v: unknown, path: Seg[]) => { const o: HitList = { items: [], total: 0, capped: false }; searchFrom(v, path, test, limit, o); add(o.items, o.total, path); };
  const shift = (op: TreeOp) => {
    items = items.map((h) => {
      const p = shiftPath(h.path, op);
      return p === h.path || p === null ? h : { ...h, path: p, pathText: formatJsonPath(p), key: p.length ? p[p.length - 1] : null };
    });
  };
  let at: Seg[];
  if ("op" in change) {
    const { op } = change;
    at = opPath(op);
    if (op.k === "remove") { remove(op.path, change.value); shift(op); }
    else if (op.k === "insert") { shift(op); addTree(change.value, at); }
    else {
      shift(op);
      // The node itself is tested again with its new key; its subtree's matches do not change.
      if (matches(change.value, op.from, test)) { total--; items = items.filter((h) => h.path.length !== at.length || !startsWith(h.path, at)); }
      if (matches(change.value, op.to, test)) add([hitOf(change.value, at)], 1, at);
    }
  } else {
    at = change.path;
    remove(at, change.old);
    addTree(change.value, at);
  }
  // Containers above the change show a preview of their values, which may have changed.
  items = items.map((h) => (h.path.length < at.length && startsWith(at, h.path) ? hitOf(valueAt(root, h.path), h.path) : h));
  return { items, total, capped: total > items.length };
}
