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

  constructor(root: unknown, opts: { lineKeys?: boolean } = {}) {
    this.lineKeys = !!opts.lineKeys;
    const r: Entry = { value: root, key: null, seg: null, depth: -1, parent: null, expanded: true };
    this.entries = childCountOf(root) > 0 ? this.children(r) : [{ ...r, depth: 0, expanded: false }];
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

  /** Paths of the expanded containers, parents before children (pre-order): what a reload re-expands. */
  expandedPaths(): Seg[][] {
    const out: Seg[][] = [];
    for (let i = 0; i < this.entries.length; i++) {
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
      index: i, depth: e.depth, key: e.key, type, childCount: childCountOf(e.value), expanded: e.expanded,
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
      const d = p, want = String(path[p]);
      let i = from;
      for (; i < this.entries.length && this.entries[i].depth >= d; i++) {
        if (this.entries[i].depth === d && String(this.entries[i].seg) === want) break;
      }
      if (i >= this.entries.length || this.entries[i].depth !== d) return -1;
      at = i;
    }
    return at;
  }

  private subtreeEnd(index: number): number {
    const d = this.entries[index].depth;
    let i = index + 1;
    while (i < this.entries.length && this.entries[i].depth > d) i++;
    return i;
  }

  private children(parent: Entry): Entry[] {
    const v = parent.value, depth = parent.depth + 1, root = parent.parent === null && parent.depth === -1;
    const mk = (seg: Seg, value: unknown): Entry => {
      const key = root && this.lineKeys ? (isInvalid(value) ? value.line : (seg as number) + 1) : seg;
      return { value, key, seg, depth, parent, expanded: false };
    };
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
