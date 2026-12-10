import type { Seg } from "./types";

/**
 * A structural change, as the worker applies it to its data (the host has already changed the text).
 * remove: `id` is the undo record, under which the removed value is kept so an undo re-inserts it without parsing.
 * insert: at `index` among the container's members (objects: `key`, its position in key order); `id`: restore the kept
 * value if there is one, else parse `json`; `line`: a whole JSONL line (1-based), which may be invalid (an undo).
 * rename: the key keeps its position; `index`: its position after the rename, if that can differ (an index-like key,
 * which JavaScript lists first).
 */
export type TreeOp =
  | { k: "remove"; path: Seg[]; id: number }
  | { k: "insert"; parent: Seg[]; index: number; key?: string; json: string; id?: number; line?: number }
  | { k: "rename"; parent: Seg[]; from: string; to: string; index?: number };

/** The node the operation creates, removes or renames (rename: its new path). */
export const opPath = (op: TreeOp): Seg[] =>
  op.k === "remove" ? op.path : op.k === "insert" ? [...op.parent, op.key ?? op.index] : [...op.parent, op.to];

const startsWith = (path: Seg[], prefix: Seg[]) => prefix.length <= path.length && prefix.every((s, i) => s === path[i]);

/** Where `path` is after `op`: later array items move by one, a renamed key is replaced; null if `op` removed it. */
export function shiftPath(path: Seg[], op: TreeOp): Seg[] | null {
  if (op.k === "rename") {
    const at = op.parent.length;
    return path.length > at && path[at] === op.from && startsWith(path, op.parent) ? [...op.parent, op.to, ...path.slice(at + 1)] : path;
  }
  const parent = op.k === "remove" ? op.path.slice(0, -1) : op.parent, at = parent.length;
  if (op.k === "remove" && startsWith(path, op.path)) return null;
  if (path.length <= at || typeof path[at] !== "number" || !startsWith(path, parent)) return path;
  const i = path[at] as number, from = op.k === "remove" ? (op.path[at] as number) : op.index;
  if (typeof from !== "number" || op.k === "insert" && op.key !== undefined) return path;
  if (op.k === "remove" ? i > from : i >= from) return [...parent, op.k === "remove" ? i - 1 : i + 1, ...path.slice(at + 1)];
  return path;
}

const valueAt = (root: unknown, path: Seg[]): unknown => path.reduce<unknown>((v, s) => (v as Record<Seg, unknown>)[s], root);

/** `entries` as an object with own keys only (Object.fromEntries does not treat "__proto__" as the prototype). */
const objectOf = (entries: [string, unknown][]) => Object.fromEntries(entries);

/** Puts `v` at `path` (in its parent); returns the root, which is `v` itself for []. */
function setAt(root: unknown, path: Seg[], v: unknown): unknown {
  if (!path.length) return v;
  (valueAt(root, path.slice(0, -1)) as Record<Seg, unknown>)[path[path.length - 1]] = v;
  return root;
}

/** Applies `op` to the data. Objects are rebuilt (in key order) only for an insert before the end and a rename. */
export function applyOp(root: unknown, op: TreeOp, kept: Map<number, unknown>, parse: (json: string) => unknown): { root: unknown; value: unknown } {
  if (op.k === "remove") {
    const parent = valueAt(root, op.path.slice(0, -1)) as Record<Seg, unknown> | unknown[], last = op.path[op.path.length - 1];
    let value: unknown;
    if (Array.isArray(parent)) value = parent.splice(last as number, 1)[0];
    else { value = parent[last]; delete parent[last]; }
    kept.set(op.id, value);
    return { root, value };
  }
  if (op.k === "insert") {
    let value: unknown;
    if (op.id !== undefined && kept.has(op.id)) { value = kept.get(op.id); kept.delete(op.id); }
    else value = parse(op.json);
    const parent = valueAt(root, op.parent);
    if (Array.isArray(parent)) { parent.splice(op.index, 0, value); return { root, value }; }
    const o = parent as Record<string, unknown>, keys = Object.keys(o);
    if (op.index >= keys.length) { Object.defineProperty(o, op.key!, { value, enumerable: true, writable: true, configurable: true }); return { root, value }; }
    const entries = keys.map((k): [string, unknown] => [k, o[k]]);
    entries.splice(op.index, 0, [op.key!, value]);
    return { root: setAt(root, op.parent, objectOf(entries)), value };
  }
  const o = valueAt(root, op.parent) as Record<string, unknown>;
  const entries = Object.keys(o).map((k): [string, unknown] => [k === op.from ? op.to : k, o[k]]);
  if (op.index !== undefined) {
    const at = entries.findIndex(([k]) => k === op.to);
    entries.splice(op.index, 0, ...entries.splice(at, 1));
  }
  const rebuilt = objectOf(entries);
  return { root: setAt(root, op.parent, rebuilt), value: rebuilt[op.to] };
}
