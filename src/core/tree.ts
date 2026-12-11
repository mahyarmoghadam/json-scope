import { invalidLines } from "./parse";
import type { InvalidLine, Row, Seg, ValueType } from "./types";

interface Entry { value: unknown; key: Seg | null; seg: Seg | null; depth: number; parent: Entry | null; expanded: boolean }

/** Deep expand stops here: Chromium cannot scroll a list taller than ~1.5M rows of 22 px. */
export const MAX_ROWS = 1_000_000;

const isInvalid = (v: unknown): v is InvalidLine => typeof v === "object" && v !== null && invalidLines.has(v);

export function typeOf(v: unknown): ValueType {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "object") return JSON.isRawJSON(v) ? "number" : isInvalid(v) ? "invalid" : "object";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return typeof v as ValueType;
  return "null";
}

const childCountOf = (v: unknown): number => {
  const t = typeOf(v);
  return t === "array" ? (v as unknown[]).length : t === "object" ? Object.keys(v as object).length : 0;
};

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, Math.max(0, max - 1)) + "…" : s);

// Long enough for the hover tooltip; CSS ellipsis does the visible clipping.
export function preview(v: unknown, max = 1000): string {
  switch (typeOf(v)) {
    case "string": return clip(JSON.stringify(v), max);
    case "number": return JSON.isRawJSON(v) ? (v as { rawJSON: string }).rawJSON : String(v);
    case "boolean": return String(v);
    case "null": return "null";
    case "invalid": return clip((v as InvalidLine).raw, max);
    case "object": {
      const strs: string[] = [];
      for (const k in v as object) {
        const x = (v as Record<string, unknown>)[k];
        if (typeof x === "string") { strs.push(x); if (strs.length === 3) break; }
      }
      return clip(strs.join(" · "), max);
    }
    default: return "";
  }
}

export class TreeModel {
  private entries: Entry[] = [];
  private lineKeys: boolean;
  /** The root's own entry: not a row (unless the root has no children), the parent of the depth-0 rows. */
  private readonly top: Entry;

  constructor(root: unknown, opts: { lineKeys?: boolean } = {}) {
    this.lineKeys = !!opts.lineKeys;
    this.top = { value: root, key: null, seg: null, depth: -1, parent: null, expanded: true };
    this.reset();
  }

  private reset(): void {
    this.entries = childCountOf(this.top.value) > 0 ? this.children(this.top) : [{ ...this.top, depth: 0, expanded: false }];
  }

  get length(): number { return this.entries.length; }

  rows(start: number, end: number): Row[] {
    const out: Row[] = [];
    for (let i = Math.max(0, start); i < Math.min(end, this.entries.length); i++) out.push(this.row(i));
    return out;
  }

  /** Rows of the ancestors of `index`, outermost first, then the row itself; [] if out of range. */
  ancestorsOf(index: number): Row[] {
    if (!this.entries[index]) return [];
    const out = [this.row(index)];
    // DFS order: a row's parent is the nearest previous row with a smaller depth.
    for (let i = index - 1, d = this.entries[index].depth; d > 0 && i >= 0; i--) {
      if (this.entries[i].depth < d) { out.push(this.row(i)); d = this.entries[i].depth; }
    }
    return out.reverse();
  }

  /** Returns true when a deep expand stopped at MAX_ROWS. */
  toggle(index: number, expand: boolean, deep = false): boolean {
    const e = this.entries[index];
    if (!e || childCountOf(e.value) === 0) return false;
    if (expand && e.expanded && !deep) return false;
    const end = this.subtreeEnd(index);
    let kids: Entry[] = [], capped = false;
    if (expand && deep) [kids, capped] = this.descendants(e, MAX_ROWS - (this.entries.length - (end - index - 1)));
    else if (expand) kids = this.children(e);
    e.expanded = expand;
    this.entries = this.entries.slice(0, index + 1).concat(kids, this.entries.slice(end));
    return capped;
  }

  /** Paths of the expanded containers, parents before children (pre-order): what a reload re-expands; the first `limit`. */
  expandedPaths(limit = Infinity): Seg[][] {
    const out: Seg[][] = [];
    for (let i = 0; i < this.entries.length && out.length < limit; i++) {
      if (this.entries[i].expanded && childCountOf(this.entries[i].value) > 0) out.push(this.pathOf(i));
    }
    return out;
  }

  /**
   * On a freshly built model: expands every container whose path (as JSON.stringify(path)) is in `paths`, in one
   * pre-order pass. A container whose children would take the rows past `limit` stays closed (true = some did).
   */
  restoreExpanded(paths: Set<string>, limit: number): boolean {
    let count = this.entries.length, capped = false;
    const out: Entry[] = [];
    const stack: { level: Entry[]; pos: number; path: Seg[] }[] = [{ level: this.entries, pos: 0, path: [] }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.pos >= top.level.length) { stack.pop(); continue; }
      const e = top.level[top.pos++], n = childCountOf(e.value);
      out.push(e);
      if (n === 0 || e.seg === null) continue;
      const path = top.path.concat(e.seg);
      if (!paths.has(JSON.stringify(path))) continue;
      if (count + n > limit) { capped = true; continue; }
      count += n;
      e.expanded = true;
      stack.push({ level: this.children(e), pos: 0, path });
    }
    this.entries = out;
    return capped;
  }

  private row(i: number): Row {
    const e = this.entries[i], type = typeOf(e.value);
    return {
      index: i, depth: e.depth, key: e.key, path: this.pathOf(i), type, childCount: childCountOf(e.value), expanded: e.expanded,
      preview: type === "array" || (type === "object" && e.expanded) ? "" : preview(e.value),
    };
  }

  pathOf(index: number): Seg[] {
    const out: Seg[] = [];
    for (let e: Entry | null = this.entries[index]; e; e = e.parent) if (e.seg !== null) out.push(e.seg);
    return out.reverse();
  }

  valueAt(index: number): unknown { return this.entries[index]?.value; }

  /**
   * Shows `v` at `path` (the caller has already put it in its parent); returns its row, or -1 if no row shows it.
   * Collapsed ancestors stay collapsed: they read the new value from the parent when expanded.
   */
  replace(path: Seg[], v: unknown): number {
    const i = this.reveal(path, false);
    if (i < 0) return -1;
    const e = this.entries[i], open = e.expanded;
    if (open) this.toggle(i, false);
    e.value = v;
    if (open && childCountOf(v) > 0) this.toggle(i, true);
    return i;
  }

  /** The row of `path`, expanding its ancestors; with `expand` false, -1 if one is collapsed. */
  reveal(path: Seg[], expand = true): number {
    if (path.length === 0) return -1;
    let from = 0, at = -1;
    for (let p = 0; p < path.length; p++) {
      if (p > 0) {
        if (!expand && !this.entries[at].expanded) return -1;
        this.toggle(at, true);
        from = at + 1;
      }
      const d = p, seg = path[p], want = String(seg);
      let i = from;
      for (; i < this.entries.length && this.entries[i].depth >= d; i++) {
        const e = this.entries[i];
        // Same type: compare as is (String() on every row is slow on a 1M-row list); "1" and 1 still match.
        if (e.depth === d && (typeof e.seg === typeof seg ? e.seg === seg : String(e.seg) === want)) break;
      }
      if (i >= this.entries.length || this.entries[i].depth !== d) return -1;
      at = i;
    }
    return at;
  }

  /*
   * Structural changes. The caller has already changed the data (core/ops applyOp); these change only the rows that
   * show it: the node's own rows, and the index of the array items after it. `parentValue` is the container now (an
   * object may have been rebuilt). Collapsed parents read their new children when expanded.
   */

  removeNode(path: Seg[]): void {
    const seg = path[path.length - 1], parent = this.shown(path.slice(0, -1));
    if (parent) {
      const [start, end, d] = this.childRange(parent.index), i = this.childAt(start, end, d, seg);
      if (i >= 0) {
        this.entries.splice(i, this.subtreeEnd(i) - i);
        if (typeof seg === "number") this.renumber(parent.entry, i, d, -1);
      }
    }
    if (path.length === 1) this.rootChanged(seg, -1);
  }

  insertNode(parent: Seg[], index: number, parentValue: unknown): void {
    const p = this.shown(parent, parentValue);
    if (p && (p.index < 0 || p.entry.expanded)) {
      const [start, end, d] = this.childRange(p.index);
      let pos = end;
      for (let i = start, k = 0; i < end; i++) if (this.entries[i].depth === d && k++ === index) { pos = i; break; }
      const seg = Array.isArray(parentValue) ? index : Object.keys(parentValue as object)[index];
      this.entries.splice(pos, 0, this.entryOf(p.entry, seg, (parentValue as Record<Seg, unknown>)[seg]));
      if (typeof seg === "number") this.renumber(p.entry, pos + 1, d, +1);
    }
    if (!parent.length) this.rootChanged(index, +1);
  }

  renameNode(parent: Seg[], from: string, to: string, parentValue: unknown): void {
    const p = this.shown(parent, parentValue);
    if (!p || (p.index >= 0 && !p.entry.expanded)) return;
    const [start, end, d] = this.childRange(p.index), i = this.childAt(start, end, d, from);
    if (i < 0) return;
    this.entries[i].seg = to; this.entries[i].key = to;
    // An index-like key moves (JavaScript lists those first): the row and its rows go to the key's new place.
    const want = Object.keys(parentValue as object).indexOf(to);
    let k = 0;
    for (let j = start; j < i; j++) if (this.entries[j].depth === d) k++;
    if (k === want) return;
    const block = this.entries.splice(i, this.subtreeEnd(i) - i);
    const [s2, e2] = this.childRange(p.index);
    let pos = e2;
    for (let j = s2, n = 0; j < e2; j++) if (this.entries[j].depth === d && n++ === want) { pos = j; break; }
    this.entries.splice(pos, 0, ...block);
  }

  /**
   * The container at `path` if it has a row (index; -1 for the root), its value updated to `value` if given;
   * null if it is not shown (a collapsed ancestor).
   */
  private shown(path: Seg[], value?: unknown): { index: number; entry: Entry } | null {
    if (!path.length) {
      if (value !== undefined) this.top.value = value;
      return this.isRootRow() ? null : { index: -1, entry: this.top };
    }
    const i = this.reveal(path, false);
    if (i < 0) return null;
    if (value !== undefined) this.entries[i].value = value;
    return { index: i, entry: this.entries[i] };
  }

  /** The root is shown as one row of its own (it has no children). */
  private isRootRow(): boolean {
    return this.entries.length === 1 && this.entries[0].depth === 0 && this.entries[0].seg === null;
  }

  /** After a change among the root's children: the root row comes or goes; JSONL invalid lines after it move by `by`. */
  private rootChanged(at: Seg, by: 1 | -1): void {
    const v = this.top.value;
    if (this.lineKeys && Array.isArray(v) && typeof at === "number") {
      // Lines after the change point move one line in the file: an invalid line's label is its line number.
      for (let i = by > 0 ? at + 1 : at; i < v.length; i++) if (isInvalid(v[i])) v[i].line += by;
      for (let i = 0; i < this.entries.length; i++) {
        const e = this.entries[i];
        if (e.depth === 0 && typeof e.seg === "number" && e.seg >= at) e.key = this.keyOf(this.top, e.seg, e.value);
      }
    }
    if (this.isRootRow() !== (childCountOf(v) === 0)) this.reset();
  }

  /** [first, end) of the rows under the container row `index` (-1: the root), and their depth. */
  private childRange(index: number): [number, number, number] {
    return index < 0 ? [0, this.entries.length, 0] : [index + 1, this.subtreeEnd(index), this.entries[index].depth + 1];
  }

  private childAt(start: number, end: number, depth: number, seg: Seg): number {
    for (let i = start; i < end; i++) if (this.entries[i].depth === depth && this.entries[i].seg === seg) return i;
    return -1;
  }

  /** Array items from row `from` on (at `depth`, under `parent`) move by `by`. */
  private renumber(parent: Entry, from: number, depth: number, by: 1 | -1): void {
    for (let i = from; i < this.entries.length && this.entries[i].depth >= depth; i++) {
      const e = this.entries[i];
      if (e.depth !== depth) continue;
      e.seg = (e.seg as number) + by;
      e.key = this.keyOf(parent, e.seg, e.value);
    }
  }

  private subtreeEnd(index: number): number {
    const d = this.entries[index].depth;
    let i = index + 1;
    while (i < this.entries.length && this.entries[i].depth > d) i++;
    return i;
  }

  /** The label of a child: JSONL root rows show line numbers (an invalid line, its line in the file). */
  private keyOf(parent: Entry, seg: Seg, value: unknown): Seg {
    return parent === this.top && this.lineKeys ? (isInvalid(value) ? value.line : (seg as number) + 1) : seg;
  }

  private entryOf(parent: Entry, seg: Seg, value: unknown): Entry {
    return { value, key: this.keyOf(parent, seg, value), seg, depth: parent.depth + 1, parent, expanded: false };
  }

  private children(parent: Entry): Entry[] {
    const v = parent.value;
    const mk = (seg: Seg, value: unknown): Entry => this.entryOf(parent, seg, value);
    if (Array.isArray(v)) { const out = new Array<Entry>(v.length); for (let i = 0; i < v.length; i++) out[i] = mk(i, v[i]); return out; }
    return Object.keys(v as object).map(k => mk(k, (v as Record<string, unknown>)[k]));
  }

  // Iterative pre-order DFS; marks every container expanded. Stops after `limit` rows (true = stopped early):
  // shortcut: containers open at that point stay expanded with only their first children; collapse and expand them to see all.
  private descendants(top: Entry, limit: number): [Entry[], boolean] {
    const out: Entry[] = [];
    const stack: Entry[][] = [this.children(top)], pos = [0];
    while (stack.length) {
      const level = stack[stack.length - 1], i = pos[pos.length - 1]++;
      if (i >= level.length) { stack.pop(); pos.pop(); continue; }
      if (out.length >= limit) return [out, true];
      const c = level[i];
      out.push(c);
      if (childCountOf(c.value) > 0) { c.expanded = true; stack.push(this.children(c)); pos.push(0); }
    }
    return [out, false];
  }
}
