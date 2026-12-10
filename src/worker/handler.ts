import { visit } from "jsonc-parser";
import { invalidLine, parseDocument, parseText } from "../core/parse";
import { MAX_ROWS, TreeModel } from "../core/tree";
import { formatJsPath, formatJsonPath } from "../core/path";
import { search } from "../core/search";
import { runJsonPath } from "../core/jsonpath";
import { cellOf, cellText, cellType, columnsOf, isTabular, tableView } from "../core/table";
import { EDIT_MAX, PANEL_MAX, shownValue } from "../core/value";
import type { CopyTarget, FromWorker, ToWorker } from "../shared/protocol";
import type { Seg, Shown } from "../core/types";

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
export function createHandler(post: (m: FromWorker) => void, copyMax = 50_000_000): (m: ToWorker) => void {
  let root: unknown;
  let tree: TreeModel | null = null;
  let table: { arr: unknown[]; cols: string[]; path: Seg[] } | null = null;
  let lineKeys = false;
  let view: { key: string; idx: number[] } | null = null;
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
      kept = m.keep ? { open: open ?? new Set(), sel } : null;
      const bytes = new Uint8Array(m.bytes);
      // Let the old content go before parsing: a reload then peaks at what an open does, not twice that.
      root = undefined; tree = null; table = null; view = null;
      const r = parseDocument(bytes, m.kind);
      if (!r.ok) { post({ t: "parseError", error: r.error, stats: r.stats }); return; }
      root = r.root;
      lineKeys = m.kind === "jsonl";
      tree = new TreeModel(root, { lineKeys });
      const capped = open !== null && tree.restoreExpanded(open, MAX_ROWS);
      let focus = -1;
      for (let n = sel?.length ?? 0; n > 0 && focus < 0; n--) focus = tree.reveal(sel!.slice(0, n), false);
      const keep = m.keep ? { keep: true as const, ...(focus >= 0 ? { focus } : {}) } : {};
      post({ t: "loaded", stats: r.stats, total: tree.length, tabularRoot: isTabular(root), ...keep });
      if (capped) post({ t: "warn", message: `Expanded the first ${MAX_ROWS.toLocaleString("en-US")} rows only.` });
      if (m.kind === "json" && bytes.length <= DUP_SCAN_MAX_BYTES) {
        const message = findDuplicate(new TextDecoder("utf-8").decode(bytes));
        if (message) post({ t: "warn", message });
      }
      return;
    }
    if (!tree) return;
    try {
      request(tree, m);
    } catch (e) {
      post({ t: "warn", message: `JSON Scope: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  /** The value at `path` (own properties only), or with `col` the column of the object there, as a table cell shows it. */
  function valueAt(path: Seg[], col?: string): [Seg[], unknown] {
    const own = (o: unknown, k: Seg) => (o !== null && typeof o === "object" && Object.hasOwn(o, k) ? (o as Record<Seg, unknown>)[k] : undefined);
    const v = path.reduce<unknown>(own, root);
    if (col === undefined || (col === "value" && (v === null || typeof v !== "object" || Array.isArray(v)))) return [path, v];
    return [[...path, col], Array.isArray(v) ? undefined : own(v, col)];
  }

  function request(tree: TreeModel, m: Exclude<ToWorker, { t: "load" }>): void {
    const at = (t: CopyTarget): [Seg[], unknown] => ("index" in t ? [tree.pathOf(t.index), tree.valueAt(t.index)] : valueAt(t.path, t.col));
    switch (m.t) {
      case "rows":
        post({ t: "rows", req: m.req, start: m.start, rows: tree.rows(m.start, m.end), total: tree.length });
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
      case "reveal": {
        const i = tree.reveal(m.path);
        post(i < 0 ? { t: "changed", total: tree.length } : { t: "changed", total: tree.length, focus: i });
        break;
      }
      case "query":
        try {
          const hits = m.mode === "jsonpath" ? runJsonPath(root, m.q) : search(root, m.q, m.mode === "regex" ? { regex: true } : {});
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
          if (m.line === undefined || !lineKeys || m.path.length !== 1) throw e;
          v = invalidLine(m.line, m.json, (e as Error).message);
        }
        const key = m.path[m.path.length - 1];
        let focus = -1;
        if (!m.path.length) { root = v; tree = new TreeModel(root, { lineKeys }); }
        else {
          const parent = valueAt(m.path.slice(0, -1))[1];
          if (parent === null || typeof parent !== "object") break;
          (parent as Record<Seg, unknown>)[key] = v;
          focus = tree.replace(m.path, v);
        }
        // The table keeps its columns (the webview's headers); its rows and sort/filter order are read again.
        if (table) { const a = valueAt(table.path)[1]; if (Array.isArray(a)) table.arr = a; }
        view = null;
        post(focus < 0 ? { t: "changed", total: tree.length } : { t: "changed", total: tree.length, focus });
        break;
      }
      case "table": {
        let v: unknown = root;
        for (const s of m.path) v = v !== null && typeof v === "object" ? (v as Record<Seg, unknown>)[s] : undefined;
        view = null;
        if (!Array.isArray(v)) { table = null; post({ t: "tableMeta", path: m.path, columns: [], count: 0 }); break; }
        table = { arr: v, cols: columnsOf(v), path: m.path };
        post({ t: "tableMeta", path: m.path, columns: table.cols, count: v.length });
        break;
      }
      case "tableRows": {
        if (!table) break;
        const key = JSON.stringify([m.sort, m.filters]);
        if (view?.key !== key) view = { key, idx: tableView(table.arr, table.cols, m.sort, m.filters) };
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
