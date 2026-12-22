import { visit } from "jsonc-parser";
import { blankJsonc } from "../core/jsonc";
import { invalidLine, invalidLines, parseDocument, parseText } from "../core/parse";
import { MAX_ROWS, TreeModel } from "../core/tree";
import { formatJsPath, formatJsonPath, goTo } from "../core/path";
import { MAX_OPEN } from "../core/places";
import { search, updateHits, type HitChange } from "../core/search";
import { applyOp, opPath, shiftPath, type TreeOp } from "../core/ops";
import { runJsonPath } from "../core/jsonpath";
import { toCsv } from "../core/csv";
import { cellOf, cellText, cellType, colPath, columnsOf, isTabular, tableView, viewInsert, viewRemove, viewUpdate } from "../core/table";

/** Flattening that gives more columns than this keeps the table unflattened. */
const MAX_FLAT_COLUMNS = 500;
import { EDIT_MAX, PANEL_MAX, shownValue } from "../core/value";
import type { CopyTarget, FromWorker, ToWorker } from "../shared/protocol";
import type { HitList, Seg, Shown } from "../core/types";

const startsWith = (path: Seg[], prefix: Seg[]) => prefix.length <= path.length && prefix.every((s, i) => s === path[i]);

/** First duplicate key in a JSON text, as a warning message (or null). */
function findDuplicate(text: string): string | null {
  const stack: Set<string>[] = [];
  let msg: string | null = null;
  visit(text, {
    onObjectBegin: () => { stack.push(new Set()); },
    onObjectEnd: () => { stack.pop(); },
    onObjectProperty: (name, _o, _l, _sl, _sc, path) => {
      const keys = stack[stack.length - 1];
      if (msg === null && keys.has(name)) msg = `Duplicate key "${name}" at ${formatJsonPath(path())} (last value shown)`;
      keys.add(name);
    },
  });
  return msg;
}

const MB = 1024 * 1024;
/** Above this the duplicate-key scan (a second full pass) is skipped: it would block the worker for seconds. */
const DUP_SCAN_MAX_BYTES = 100 * MB;

/** `copyMax`: longest text "copy" sends to the clipboard, in chars. */
/** A value with comments or trailing commas (an undo in a JSONC file puts one back); `e` if it is not JSONC either. */
function jsonc(json: string, e: unknown): unknown {
  const blanked = blankJsonc(json);
  if (blanked === json) throw e;
  return parseText(blanked);
}

export function createHandler(post: (m: FromWorker) => void, copyMax = 50_000_000): (m: ToWorker) => void {
  let root: unknown;
  let tree: TreeModel | null = null;
  let table: { arr: unknown[]; cols: string[]; path: Seg[]; flat: boolean } | null = null;
  /** Posts the table's columns (`keep`: the same table, its sort, filters and selection stay). */
  const tableMeta = (keep?: true) => post({
    t: "tableMeta", path: table!.path, columns: table!.cols, count: table!.arr.length, ...(keep ? { keep } : {}), ...(table!.flat ? { flat: true as const } : {}),
  });
  let lineKeys = false;
  type Sort = { col: string; dir: 1 | -1 } | null;
  let view: { key: string; idx: number[]; sort: Sort; filters: Record<string, string> } | null = null;
  /** The table's rows in this sort and with these filters: the cached view when it is the same one. */
  const viewOf = (t: NonNullable<typeof table>, sort: Sort, filters: Record<string, string>) => {
    const key = JSON.stringify([sort, filters]);
    return view?.key === key ? view : { key, idx: tableView(t.arr, t.cols, sort, filters), sort, filters };
  };
  /** The last text search (plain or regex), kept up to date in place after each change. */
  let query: { req: number; q: string; opts: { regex?: boolean }; hits: HitList } | null = null;
  /** Values removed by an operation, by its undo record id: an undo puts the same value back, without parsing. */
  const removed = new Map<number, unknown>();
  /** The place the last keep-load kept: what was expanded and the selected path. */
  let kept: { open: Set<string>; sel: Seg[] | null } | null = null;

  return (m) => {
    // Load failures propagate (the webview shows its fatal view); later requests only warn.
    if (m.t === "load") {
      // A reload keeps the place: what was expanded, and the selected node, by path (read before the old tree goes).
      // With no tree (the last load was invalid) or an unknown selection, the last keep-load's place is kept.
      let open: Set<string> | null = null, sel: Seg[] | null = null;
      if (m.keep) {
        const s = m.keep.selected;
        open = tree ? new Set(tree.expandedPaths().map((p) => JSON.stringify(p))) : kept?.open ?? null;
        sel = tree && s >= 0 && s < tree.length ? tree.pathOf(s) : kept?.sel ?? null;
      }
      if (m.place) { open = new Set(m.place.open.map((p) => JSON.stringify(p))); sel = m.place.sel; }
      kept = m.keep ? { open: open ?? new Set(), sel } : null;
      const bytes = new Uint8Array(m.bytes);
      // Let the old content go before parsing: a reload then peaks at what an open does, not twice that.
      root = undefined; tree = null; table = null; view = null; query = null; removed.clear();
      const r = parseDocument(bytes, m.kind);
      if (!r.ok) { post({ t: "parseError", error: r.error, stats: r.stats }); return; }
      root = r.root;
      lineKeys = m.kind === "jsonl";
      tree = new TreeModel(root, { lineKeys });
      const capped = open !== null && tree.restoreExpanded(open, MAX_ROWS);
      let focus = -1;
      for (let n = sel?.length ?? 0; n > 0 && focus < 0; n--) focus = tree.reveal(sel!.slice(0, n), false);
      post({ t: "loaded", stats: r.stats, total: tree.length, tabularRoot: isTabular(root), ...(m.keep ? { keep: true as const } : {}), ...(focus >= 0 ? { focus } : {}) });
      if (capped) post({ t: "warn", message: `Expanded the first ${MAX_ROWS.toLocaleString("en-US")} rows only.` });
      if (m.kind === "json" && bytes.length <= DUP_SCAN_MAX_BYTES) {
        const message = findDuplicate(new TextDecoder("utf-8").decode(bytes));
        if (message) post({ t: "warn", message });
      }
      return;
    }
    // An apply is always answered: the webview sends no other operation until it is.
    if (!tree) { if (m.t === "apply") post({ t: "changed", total: 0, applied: true }); return; }
    try {
      request(tree, m);
    } catch (e) {
      post({ t: "warn", message: `JSON Scope: ${e instanceof Error ? e.message : String(e)}` });
      if (m.t === "apply") post({ t: "changed", total: tree.length, applied: true });
    }
  };

  /** The value at `path` (own properties only), or with `col` the column of the object there, as a table cell shows it. */
  function valueAt(path: Seg[], col?: string): [Seg[], unknown] {
    const own = (o: unknown, k: Seg) => (o !== null && typeof o === "object" && Object.hasOwn(o, k) ? (o as Record<Seg, unknown>)[k] : undefined);
    const v = path.reduce<unknown>(own, root);
    if (col === undefined || (col === "value" && (v === null || typeof v !== "object" || Array.isArray(v)))) return [path, v];
    // A flattened column: the value at its path inside the row, read as the table reads it.
    const cp = colPath(col);
    return [[...path, ...cp], Array.isArray(v) ? undefined : cp.length > 1 ? cellOf(v, col) : own(v, col)];
  }

  function newTree(): TreeModel {
    tree = new TreeModel(root, { lineKeys });
    return tree;
  }

  /** Where the selection goes after removing `path` (read before it goes): the next sibling, else the previous, else the parent. */
  function afterRemove(path: Seg[]): Seg[] {
    const parent = path.slice(0, -1), v = valueAt(parent)[1], seg = path[path.length - 1];
    if (Array.isArray(v)) { const i = seg as number; return i + 1 < v.length ? path : i > 0 ? [...parent, i - 1] : parent; }
    const ks = Object.keys(v as object), k = ks.indexOf(seg as string);
    return k + 1 < ks.length ? [...parent, ks[k + 1]] : k > 0 ? [...parent, ks[k - 1]] : parent;
  }

  /** Columns for keys of the table's row `i` it does not have yet (appended); posts tableMeta if any. */
  function newColumns(i: number): void {
    const row = table!.arr[i];
    if (row === null || typeof row !== "object" || Array.isArray(row)) return;
    const add = columnsOf([row], table!.flat).filter((k) => !table!.cols.includes(k));
    if (!add.length) return;
    table!.cols = [...table!.cols, ...add];
    tableMeta(true);
  }

  /** Something inside the table's row at `path` changed: the row is placed again; returns its view position (-1: filtered out). */
  function rowChanged(path: Seg[]): number | undefined {
    const i = path[table!.path.length] as number;
    // Flattened, a change deeper in the row can add columns too.
    if (table!.flat || path.length <= table!.path.length + 2) newColumns(i);
    if (!view) return undefined;
    const r = viewUpdate(view.idx, i, table!.arr, table!.cols, view.sort, view.filters);
    view.idx = r.idx;
    return r.at;
  }

  /** Brings the last text search's hits up to date and posts them. */
  function hitsChanged(change: HitChange): void {
    if (!query) return;
    query.hits = updateHits(query.hits, change, root, query.q, query.opts);
    post({ t: "results", req: query.req, hits: query.hits });
  }

  function apply(tree: TreeModel, op: TreeOp): void {
    const target = op.k === "remove" ? afterRemove(op.path) : null;
    const parse = (json: string) => {
      try {
        return parseText(json);
      } catch (e) {
        // An undo puts back a JSONL line that was invalid.
        if (op.k !== "insert" || op.line === undefined || !lineKeys || op.parent.length) return jsonc(json, e);
        return invalidLine(op.line, json, (e as Error).message);
      }
    };
    const r = applyOp(root, op, removed, parse);
    root = r.root;
    const parentOf = (p: Seg[]) => valueAt(p)[1];
    if (op.k === "remove") tree.removeNode(op.path);
    else if (op.k === "insert") tree.insertNode(op.parent, op.index, parentOf(op.parent));
    else tree.renameNode(op.parent, op.from, op.to, parentOf(op.parent));
    const at = op.k === "remove" ? target! : opPath(op);
    const focus = at.length ? tree.reveal(at) : 0;

    let tableFocus: number | undefined, hidden = false;
    if (table) {
      const tp = table.path, path = opPath(op);
      if (op.k === "remove" && startsWith(tp, op.path)) {
        // The table, or a container above it, is gone.
        post({ t: "tableMeta", path: tp, columns: [], count: 0 });
        table = null; view = null;
      } else if (op.k === "remove" && op.path.length === tp.length + 1 && startsWith(op.path, tp)) {
        const i = op.path[tp.length] as number;
        if (view) {
          const was = view.idx.indexOf(i);
          view.idx = viewRemove(view.idx, i);
          // The row that moved up into its place, or the new last row.
          if (was >= 0) tableFocus = Math.min(was, view.idx.length - 1);
        }
      } else if (op.k === "insert" && op.parent.length === tp.length && startsWith(op.parent, tp)) {
        if (view) {
          const v = viewInsert(view.idx, op.index, table.arr, table.cols, view.sort, view.filters);
          view.idx = v.idx;
          if (v.at < 0) hidden = true; else tableFocus = v.at;
        }
        newColumns(op.index);
      } else if (path.length > tp.length && startsWith(path, tp)) {
        tableFocus = rowChanged(op.k === "remove" ? op.path : path);
      } else {
        // A change before the table in an array above it, or a renamed container above it: the table's path moves.
        const p = shiftPath(tp, op);
        if (p && p !== tp && p.some((s, k) => s !== tp[k])) {
          table.path = p;
          tableMeta(true);
        }
      }
    }
    hitsChanged({ op, value: r.value });
    post({
      t: "changed", applied: true, total: tree.length, ...(focus >= 0 ? { focus } : {}),
      ...(tableFocus !== undefined && tableFocus >= 0 ? { tableFocus } : {}), ...(hidden ? { hidden: true as const } : {}),
    });
  }

  function request(tree: TreeModel, m: Exclude<ToWorker, { t: "load" }>): void {
    const at = (t: CopyTarget): [Seg[], unknown] => ("index" in t ? [tree.pathOf(t.index), tree.valueAt(t.index)] : valueAt(t.path, t.col));
    switch (m.t) {
      case "rows":
        post({ t: "rows", req: m.req, start: m.start, rows: tree.rows(m.start, m.end), total: tree.length });
        break;
      case "place":
        post({ t: "place", open: tree.expandedPaths(MAX_OPEN), sel: m.selected >= 0 && m.selected < tree.length ? tree.pathOf(m.selected) : null });
        break;
      case "ancestors":
        post({ t: "ancestors", req: m.req, rows: tree.ancestorsOf(m.index) });
        break;
      case "toggle": {
        const capped = tree.toggle(m.index, m.expand, m.deep);
        post({ t: "changed", total: tree.length });
        if (capped) post({ t: "warn", message: `Expanded the first ${MAX_ROWS.toLocaleString("en-US")} rows only.` });
        break;
      }
      case "goTo": {
        // The root itself is no row: its first row (the top) stands for it.
        const r = goTo(root, m.paths, (v) => invalidLines.has(v)), i = r.path.length ? tree.reveal(r.path) : tree.length ? 0 : -1;
        post({ t: "changed", total: tree.length, ...(i < 0 ? {} : { focus: i }), ...(r.missing ? { note: r.missing } : {}) });
        break;
      }
      case "reveal": {
        const i = tree.reveal(m.path);
        post(i < 0 ? { t: "changed", total: tree.length } : { t: "changed", total: tree.length, focus: i });
        break;
      }
      case "forgetQuery":
        query = null;
        break;
      case "query":
        try {
          query = null;
          const opts = m.mode === "regex" ? { regex: true } : {};
          const hits = m.mode === "jsonpath" ? runJsonPath(root, m.q) : search(root, m.q, opts);
          if (m.mode !== "jsonpath") query = { req: m.req, q: m.q, opts, hits };
          post({ t: "results", req: m.req, hits });
        } catch (e) {
          post({ t: "queryError", req: m.req, message: e instanceof Error ? e.message : String(e) });
        }
        break;
      case "copy": {
        const [path, v] = at(m);
        if (v === undefined) { post({ t: "warn", message: "Nothing to copy here." }); break; }
        let text: string;
        try {
          text = m.what === "path" ? formatJsonPath(path)
            : m.what === "jspath" ? formatJsPath(path)
            : m.what === "key" ? String(path.length ? path[path.length - 1] : "")
            : typeof v === "string" ? v : JSON.stringify(v, null, 2);
        } catch (e) {
          if (!(e instanceof RangeError)) throw e; // "Invalid string length": longer than V8 allows
          post({ t: "warn", message: "Value is too large to copy" });
          break;
        }
        if (text.length > copyMax) post({ t: "warn", message: `Value is too large to copy (${(text.length / MB).toFixed(1)} MB)` });
        else post({ t: "copyText", text });
        break;
      }
      case "value": {
        const [path, v] = at(m);
        post({ t: "value", req: m.req, path, shown: v === undefined ? null : shownValue(v, m.edit ? EDIT_MAX : PANEL_MAX) });
        break;
      }
      case "open": {
        const v = at(m)[1];
        if (v === undefined) { post({ t: "warn", message: "Nothing to open here." }); break; }
        let s: Shown;
        try {
          s = shownValue(v, Infinity);
        } catch (e) {
          if (!(e instanceof RangeError)) throw e; // longer than V8 strings allow
          post({ t: "warn", message: "Value is too large to open" });
          break;
        }
        if (s.text.length > copyMax) post({ t: "warn", message: `Value is too large to open (${(s.text.length / MB).toFixed(1)} MB)` });
        else post({ t: "openText", text: s.text, json: s.embedded || (s.type !== "string" && s.type !== "invalid") });
        break;
      }
      case "edit": {
        let v: unknown;
        try {
          v = parseText(m.json);
        } catch (e) {
          if (m.line === undefined || !lineKeys || m.path.length !== 1) v = jsonc(m.json, e);
          else v = invalidLine(m.line, m.json, (e as Error).message);
        }
        const key = m.path[m.path.length - 1], old = valueAt(m.path)[1];
        let focus = -1;
        // The handler's tree, not just this call's parameter: later requests use the new one.
        if (!m.path.length) { root = v; tree = newTree(); }
        else {
          const parent = valueAt(m.path.slice(0, -1))[1];
          if (parent === null || typeof parent !== "object") break;
          (parent as Record<Seg, unknown>)[key] = v;
          focus = tree.replace(m.path, v);
        }
        let tableFocus: number | undefined;
        if (table && m.path.length > table.path.length && startsWith(m.path, table.path)) tableFocus = rowChanged(m.path);
        else if (table) {
          // The table itself or a container above it: its columns stay (the webview's headers); rows and order are read again.
          const a = valueAt(table.path)[1]; if (Array.isArray(a)) table.arr = a;
          view = null;
        }
        hitsChanged({ k: "set", path: m.path, old, value: v });
        post({ t: "changed", total: tree.length, ...(focus >= 0 ? { focus } : {}), ...(tableFocus !== undefined && tableFocus >= 0 ? { tableFocus } : {}) });
        break;
      }
      case "apply": {
        apply(tree, m.op);
        break;
      }
      case "table": {
        let v: unknown = root;
        for (const s of m.path) v = v !== null && typeof v === "object" ? (v as Record<Seg, unknown>)[s] : undefined;
        view = null;
        if (!Array.isArray(v)) { table = null; post({ t: "tableMeta", path: m.path, columns: [], count: 0 }); break; }
        let cols = m.flat ? columnsOf(v, true) : columnsOf(v), flat = !!m.flat;
        // Too wide to read or render: stays unflattened (tableMeta without flat sets the toggle off).
        if (flat && cols.length > MAX_FLAT_COLUMNS) {
          post({ t: "warn", message: `Too many nested keys to flatten (${cols.length.toLocaleString("en-US")} columns). The table stays unflattened.` });
          cols = columnsOf(v);
          flat = false;
        }
        table = { arr: v, cols, path: m.path, flat };
        tableMeta(m.keep);
        break;
      }
      case "exportCsv": {
        // Always an answer: the view waits for one ("Preparing CSV…").
        if (!table) { post({ t: "csvError", message: "The table is not ready yet. Try again." }); break; }
        view = viewOf(table, m.sort, m.filters);
        let bytes: Uint8Array;
        try {
          bytes = toCsv(table.arr, table.cols, view.idx);
        } catch (e) {
          post({ t: "csvError", message: `Could not build the CSV: ${e instanceof Error ? e.message : String(e)}` });
          break;
        }
        post({ t: "csv", bytes, rows: view.idx.length });
        break;
      }
      case "tableRows": {
        if (!table) break;
        view = viewOf(table, m.sort, m.filters);
        const { arr, cols } = table;
        const sourceIndex = view.idx.slice(Math.max(0, m.start), Math.max(0, m.end));
        post({
          t: "tableRows", req: m.req, start: m.start, count: view.idx.length, sourceIndex,
          cells: sourceIndex.map((i) => cols.map((c) => cellText(cellOf(arr[i], c)))),
          types: sourceIndex.map((i) => cols.map((c) => cellType(cellOf(arr[i], c)))),
        });
        break;
      }
    }
  }
}
