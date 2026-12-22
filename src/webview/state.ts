import { batch, computed, effect, signal, untracked } from "@preact/signals";
import { jsonError, minifyJson } from "../core/edit";
import { pathsOf } from "../core/path";
import { colLabel } from "../core/table";
import type { Place } from "../core/places";
import type { ExplainedError, HitList, JsonKind, Row, Seg, Shown, Stats, ValueType } from "../core/types";
import { shiftPath, type TreeOp } from "../core/ops";
import type { CopyTarget, FromWebview, FromWorker, OpContext, OpName, OpTarget, ToWebview, ToWorker } from "../shared/protocol";
import { matchPattern, type Sort } from "./query";

export interface Crumb { index: number; row: Row }

export const total = signal(0);
export const rowCache = signal(new Map<number, Row>());
export const selected = signal(0);
/** Ancestors of the selected row, outermost first, ending with the selected row itself. */
export const selectedPath = signal<Crumb[]>([]);
/** True while the ancestors of the selected row are still being looked up (selectedPath then holds only the row). */
export const pathPending = signal(false);
/** The keyboard shortcut help is open. */
export const helpOpen = signal(false);
/** A failure outside JSON parsing (worker could not load or crashed); shown instead of the tree. */
export const fatal = signal<string | null>(null);
export const view = signal<"tree" | "table" | "results">("tree");
export const stats = signal<Stats | null>(null);
export const error = signal<ExplainedError | null>(null);
export const tooLarge = signal<number | null>(null);
export const kind = signal<JsonKind>("json");
/** Bumped on every `changed`: row indexes after the toggled row may have moved. */
export const version = signal(0);
/** Row index waiting for the user to confirm a deep expand, or null. */
export const confirmDeep = signal<number | null>(null);
export const tabularRoot = signal(false);
/** A short message next to the query bar (e.g. "Not a list of objects"); clears itself. */
export const note = signal<string | null>(null);

export type QueryMode = "search" | "regex" | "jsonpath";
export const queryMode = signal<QueryMode>("search");
export const hits = signal<HitList | null>(null);
export const queryError = signal<string | null>(null);
/** A query is running; `hits` still holds the previous answer. */
export const searching = signal(false);
/** Selected search result; kept while the tree is shown, so going back to the results keeps it. */
export const resultSel = signal(0);
/** What the last search or regex query matched with, to highlight it in the results and the tree. */
export const hitPattern = signal<RegExp | null>(null);
/** The JSONPath results are out of date (the data changed): they run again when shown, or on F3. */
const hitsStale = signal(false);
/** The listed hits' paths (JSON.stringify), to mark matching tree rows; none while out of date. */
export const hitPaths = computed(() => new Set(hitsStale.value ? [] : (hits.value?.items ?? []).map((h) => JSON.stringify(h.path))));
/** The listed hit F3 / Shift+F3 last went to (-1 after a new search), and its path, which follows its node through changes. */
let hitCursor = -1, hitAt: Seg[] | null = null;

export interface TableRow { cells: string[]; types: (ValueType | "")[]; source: number }
/** The table on screen: the array's path and its columns. */
export const table = signal<{ path: Seg[]; columns: string[]; flat?: boolean } | null>(null);
/** Rows after filtering. */
export const tableCount = signal(0);
export const tableCache = signal(new Map<number, TableRow>());
export const tableSort = signal<Sort>(null);
export const tableFilters = signal<Record<string, string>>({});
/** Selected table row (index into the filtered rows) and the column last clicked in it; null = the whole element. */
export const tableSel = signal(0);
export const tableCol = signal<string | null>(null);

export const panelOpen = signal(true);
/** What the value panel shows and where it is: undefined until the first answer, null when there is no value. */
export const panelValue = signal<{ path: Seg[]; shown: Shown } | null | undefined>(undefined);
/** How the panel shows arrays; the user's last choice sticks. */
export const panelMode = signal<"table" | "json">("table");

/**
 * The value being edited in the panel: its path (fixed when editing starts, so moving the selection does not retarget it)
 * and the text. "string": the text is the string itself; "json": the text is JSON (`embedded`: saved back as a string).
 */
export interface PanelEdit {
  path: Seg[]; text: string; mode: "string" | "json"; embedded: boolean; saving: boolean; error: string | null;
  /**
   * Edited in place in a table cell instead of in the value panel's editor: the main table's (`row`: filtered row index)
   * or the value panel's (`row`: array index).
   */
  cell: EditCell<string> | null;
}
export interface EditCell<C = string | null> { row: number; col: C; in: "table" | "panel" }
export const panelEdit = signal<PanelEdit | null>(null);

/** An edit of value `s` at `path`; null (with a note) when it cannot be edited here. */
export function editOf(path: Seg[], s: Shown, cell: PanelEdit["cell"] = null): PanelEdit | null {
  if (s.truncated) { showNote("Too long to edit here (over 2,000,000 characters): use JSON Scope: Open as Text"); return null; }
  return { path, text: s.text, mode: s.type === "string" && !s.embedded ? "string" : "json", embedded: s.embedded, saving: false, error: null, cell };
}

let editReq = 0, editCell: EditCell | null = null;
/**
 * Edit the value at `target`, which the worker first sends whole (the panel and the cells hold clipped text).
 * With `cell`, a one-line value is edited in that table cell; anything else in the value panel's editor.
 */
export function startEdit(target: CopyTarget, cell: EditCell | null = null): void {
  editReq = ++nextReq;
  editCell = cell;
  toWorker({ t: "value", req: editReq, edit: true, ...target });
}

/** Edit column `col` (null: the whole element) of filtered table row `row`. */
export function startCellEdit(row: number, col: string | null): void {
  const t = table.peek(), r = tableCache.peek().get(row);
  if (!t || !r) return;
  batch(() => { tableSel.value = row; tableCol.value = col; });
  const path = t.path.concat(r.source);
  startEdit(col === null ? { path } : { path, col }, { row, col, in: "table" });
}

function onEditValue(path: Seg[], s: Shown | null): void {
  const c = editCell;
  if (!s) return showNote(c?.col ? `This row has no "${colLabel(c.col)}" to edit` : "Nothing to edit here");
  const inline = c !== null && c.col !== null && !s.text.includes("\n");
  if (!inline) panelOpen.value = true;
  panelEdit.value = editOf(path, s, inline ? { ...c, col: c.col! } : null);
}

/** Set when Ctrl+S applied the open edit: the file is saved once the host has applied it. */
let saveAfter = false;

/**
 * Check the edited text and ask the host to apply it to the document (Ctrl+S then writes the file); the host answers
 * "edited" or "editError". `thenSave`: Ctrl+S pressed in the editor, so save the file once the edit is applied.
 */
export function saveEdit(thenSave = false): void {
  const e = panelEdit.peek();
  if (!e || e.saving) return;
  const error = e.mode === "json" ? jsonError(e.text) : null;
  if (error) {
    panelEdit.value = { ...e, error: `Not valid JSON: ${error}` };
    if (e.cell) showNote(`Not valid JSON: ${error}`);
    return;
  }
  const json = e.mode === "string" ? JSON.stringify(e.text) : e.embedded ? JSON.stringify(minifyJson(e.text)) : e.text;
  panelEdit.value = { ...e, saving: true, error: null };
  saveAfter = thenSave;
  toHost({ t: "edit", path: e.path, json });
}

/** Over this, deep expand asks first and search runs on Enter only. */
export const LARGE_BYTES = 100 * 1024 * 1024;

let worker: Worker | null = null;
let host: (m: FromWebview) => void = () => {};
let nextReq = 0, windowReq = 0, queryReq = 0, tableReq = 0, valueReq = 0;
let defaultView: "auto" | "tree" | "table" = "auto";
/** The place sent with the file being loaded (a file opened again): its view is restored once it loads. */
let placed: Place | null = null;
/** The Tree or Table view last shown (under Results). */
let under: "tree" | "table" = "tree";
effect(() => { if (view.value !== "results") under = view.value; });
/** Loads sent to the worker and not answered yet; the Flatten state a toggle asked for and the worker has not answered. */
let loadsInFlight = 0, flatAsked: boolean | null = null;
/** The last query run, to run it again on the new content after a reload. */
let lastQuery: { mode: QueryMode; q: string } | null = null;
/** Read by Results: the next results are a re-run of the same query, so keep the selected result. */
export const rerun = { keepSelection: false };
const pending = new Map<number, (rows: Row[]) => void>();

export const toWorker = (m: ToWorker) => worker?.postMessage(m);
export const toHost = (m: FromWebview) => host(m);

export function setHost(post: (m: FromWebview) => void): void {
  host = post;
}

export function attachWorker(w: Worker): void {
  worker = w;
  w.onmessage = (e: MessageEvent<FromWorker>) => onWorker(e.data);
  // An uncaught worker exception (e.g. RangeError / out of memory on a huge file) would otherwise leave "Loading…" forever.
  w.onerror = (e) => { e.preventDefault(); fail(e.message || "the data worker stopped"); };
  w.onmessageerror = () => fail("a worker message could not be read");
}

export function fail(reason: string): void {
  fatal.value = reason.replace(/^Uncaught\s+/, "");
}

export function onHost(m: ToWebview): void {
  if (m.t === "file") {
    const keep = m.keep === true && stats.peek() !== null;
    if (keep) {
      // The file changed on disk: everything stays; the worker restores the tree and onWorker re-reads the rest.
      error.value = null;
      if (panelEdit.peek()) showNote("The file changed on disk while you were editing. Applying puts your value into the new content.");
    } else if (stats.peek()) {
      // Not the first load: Revert File. The view starts over, like a freshly opened file.
      batch(() => {
        panelEdit.value = null; hits.value = null; table.value = null; view.value = "tree"; error.value = null;
        rowCache.value = new Map(); selected.value = 0; version.value++;
      });
    }
    tooLarge.value = null;
    opBusy = false; // an operation still waiting belonged to the old content
    kind.value = m.kind;
    defaultView = m.defaultView;
    // A place waits for a load that shows the file (one that failed to parse or was too large keeps it); Revert drops it.
    if (m.place) placed = m.place; else if (!keep && stats.peek()) placed = null;
    const bytes = m.bytes.slice().buffer; // the host's Uint8Array may be a view: give the worker its own buffer
    // While an earlier load is unanswered, `selected` indexes a tree the worker no longer has: -1 keeps its last place.
    const sel = loadsInFlight > 0 ? -1 : selected.peek();
    loadsInFlight++;
    const place = placed && { place: { open: placed.open, sel: placed.sel } };
    worker?.postMessage({ t: "load", bytes, kind: m.kind, ...(keep ? { keep: { selected: sel } } : {}), ...place } satisfies ToWorker, [bytes]);
  } else if (m.t === "tooLarge") tooLarge.value = m.bytes;
  else if (m.t === "error") fail(m.message);
  else if (m.t === "copyRow") toWorker({ ...m, t: "copy" });
  else if (m.t === "edited" && m.op) applied(m.op);
  else if (m.t === "opDone") opBusy = false;
  else if (m.t === "opRequest") opFromMenu(m.op, m.ctx);
  else if (m.t === "edited") {
    // An undo/redo leaves an open editor (and what is typed in it) alone; an applied edit closes it.
    if (!m.undo) {
      panelEdit.value = null;
      if (saveAfter) { saveAfter = false; toHost({ t: "save" }); }
    }
    toWorker({ t: "edit", path: m.path, json: m.json, line: m.line });
    resultsChanged();
  } else if (m.t === "editError") {
    saveAfter = false;
    const e = panelEdit.peek();
    if (e) panelEdit.value = { ...e, saving: false, error: m.message };
    if (e?.cell) showNote(m.message);
  }
  else if (m.t === "goTo") goToPaths(m.paths);
  else if (m.t === "command") {
    if (m.name === "tree") view.value = "tree";
    else if (m.name === "table") showTable();
    else if (m.name === "nextMatch" || m.name === "previousMatch") nextHit(m.name === "nextMatch" ? 1 : -1);
    else if (m.name === "shortcuts") helpOpen.value = true;
    else if (m.name === "exportCsv") exportCsv();
    else focusQuery(m.name);
  }
}

/** Exported for tests. */
export { onWorker as onWorkerMessage };

function onWorker(m: FromWorker): void {
  switch (m.t) {
    case "loaded": {
      const again = m.keep === true;
      loadsInFlight = Math.max(0, loadsInFlight - 1);
      batch(() => {
        stats.value = m.stats; total.value = m.total; tabularRoot.value = m.tabularRoot; error.value = null;
        if (again) {
          rowCache.value = new Map();
          version.value++; // the value panel and the table read their data again
          selected.value = m.focus ?? Math.min(selected.peek(), Math.max(0, m.total - 1));
        } else selected.value = m.focus ?? 0;
      });
      const t = table.peek(), p = placed;
      if (loadsInFlight === 0) placed = null; // a load still in flight carries it too
      if (again) {
        // The same table again, as a toggle on its way asked for it (the worker answers in order).
        if (t) toWorker({ t: "table", path: t.path, keep: true, ...((flatAsked ?? t.flat) ? { flat: true } : {}) });
        else if (p?.view === "table") toWorker({ t: "table", path: p.table ?? [], ...(p.flat ? { flat: true } : {}) });
        rerunQuery();
      } else if (p) {
        // A remembered Tree wins over defaultView.
        if (p.view === "table") toWorker({ t: "table", path: p.table ?? [], ...(p.flat ? { flat: true } : {}) });
      } else if (defaultView === "table" || (defaultView === "auto" && m.tabularRoot)) toWorker({ t: "table", path: [] });
      return toHost({ t: "stats", stats: m.stats });
    }
    case "parseError":
      loadsInFlight = Math.max(0, loadsInFlight - 1);
      batch(() => { stats.value = m.stats; error.value = m.error; });
      return toHost({ t: "stats", stats: m.stats });
    case "rows":
      if (m.req === windowReq) rowCache.value = new Map(m.rows.map((r) => [r.index, r]));
      return;
    case "ancestors": {
      const resolve = pending.get(m.req);
      pending.delete(m.req);
      return resolve?.(m.rows);
    }
    case "changed":
      if (m.applied) opBusy = false;
      if (m.hidden) showNote("The new row is hidden by a filter.");
      if (m.note) showNote(m.note);
      return batch(() => {
        // The table's rows moved: read them again (an empty cache also keeps a quick second Delete from using a stale row).
        if (m.applied) tableCache.value = new Map();
        if (m.tableFocus !== undefined) tableSel.value = m.tableFocus;
        total.value = m.total;
        rowCache.value = new Map();
        version.value++;
        confirmDeep.value = null; // its row index may have moved
        selected.value = m.focus ?? Math.min(selected.value, Math.max(0, m.total - 1));
      });
    case "warn": return toHost({ t: "warn", message: m.message });
    case "place": {
      // Results is shown over the tree or the table: the one under it is remembered.
      const t = (view.peek() === "results" ? under : view.peek()) === "table" ? table.peek() : null;
      return toHost({ t: "place", place: { open: m.open, sel: m.sel, view: t ? "table" : "tree", ...(t ? { table: t.path } : {}), ...(t?.flat ? { flat: true } : {}) } });
    }
    case "copyText": return toHost({ t: "copy", text: m.text });
    case "openText": return toHost(m);
    case "value":
      if (m.req === valueReq) panelValue.value = m.shown && { path: m.path, shown: m.shown };
      else if (m.req === editReq) onEditValue(m.path, m.shown);
      return;
    case "results":
      if (m.req !== queryReq) return;
      {
        // The current match where it is now; gone (deleted, no longer a match): the next F3 goes to what came after it.
        const items = m.hits.items, at = hitAt && JSON.stringify(hitAt), k = at ? items.findIndex((h) => JSON.stringify(h.path) === at) : -1;
        hitCursor = k >= 0 ? k : Math.max(-1, Math.min(hitCursor - 1, items.length - 1));
        hitAt = items[hitCursor]?.path ?? null;
      }
      batch(() => { hits.value = m.hits; queryError.value = null; searching.value = false; });
      return;
    case "queryError":
      if (m.req === queryReq) batch(() => { hits.value = null; queryError.value = m.message; searching.value = false; });
      return;
    case "tableMeta": {
      flatAsked = null;
      if (!m.columns.length) {
        showNote("Not a list of objects");
        // The worker replaced (or dropped) its table, so ours is stale. View first: Table reads table.value!.
        return batch(() => { view.value = "tree"; table.value = null; });
      }
      const flat = m.flat ? { flat: true } : {};
      if (m.keep) {
        // A reload or the Flatten toggle: same table with its selection, and the sort and filters whose columns are
        // still there (no input shows a filter on a column that is gone); the columns and rows are read again.
        const has = new Set(m.columns), sort = tableSort.peek(), filters = tableFilters.peek();
        return batch(() => {
          table.value = { path: m.path, columns: m.columns, ...flat };
          tableCount.value = m.count;
          tableCache.value = new Map();
          if (sort && !has.has(sort.col)) tableSort.value = null;
          if (Object.keys(filters).some((c) => !has.has(c))) tableFilters.value = Object.fromEntries(Object.entries(filters).filter(([c]) => has.has(c)));
        });
      }
      return batch(() => {
        table.value = { path: m.path, columns: m.columns, ...flat };
        tableCount.value = m.count;
        tableCache.value = new Map();
        tableSort.value = null;
        tableFilters.value = {};
        tableSel.value = 0;
        tableCol.value = null;
        view.value = "table";
      });
    }
    case "csv": {
      const path = exporting;
      exporting = null;
      note.value = null;
      return path ? toHost({ t: "exportCsv", bytes: m.bytes, rows: m.rows, path }) : undefined;
    }
    case "csvError":
      exporting = null;
      return showNote(m.message);
    case "tableRows":
      if (m.req === tableReq) batch(() => {
        tableCount.value = m.count;
        tableCache.value = new Map(m.sourceIndex.map((source, k) => [m.start + k, { cells: m.cells[k], types: m.types[k], source }]));
      });
      return;
  }
}

/** An operation was sent to the host and has not come back (applied by the worker, cancelled or refused). */
let opBusy = false;

/** Ask the host for a structural operation; ignored while one is under way, or if `v` (when the menu was drawn) is old. */
export function requestOp(op: OpName, target: OpTarget, v?: number): void {
  if (opBusy || (v !== undefined && v !== version.peek())) return;
  opBusy = true;
  toHost({ t: "op", op, target });
}

const rootTypeOf = (path: Seg[], type: ValueType): "object" | "array" =>
  kind.peek() === "jsonl" || typeof path[0] === "number" || (!path.length && type === "array") ? "array" : "object";

/** The menu context of a node (tree row or search result): what the menu's `when` clauses and commands read. */
export function nodeContext(path: Seg[], type: ValueType): Omit<OpContext, "webviewSection"> {
  return {
    path, nodeType: type, member: typeof path[path.length - 1] === "string", top: path.length === 1, canDelete: path.length > 0,
    rootType: rootTypeOf(path, type), jsonl: kind.peek() === "jsonl", v: version.peek(),
  };
}

/**
 * Delete, F2 (`rename`: the tree only; F2 in the table edits a cell) and Insert on a node; true if the key was one of
 * them. Insert on a leaf adds to its parent.
 */
export function opKey(e: KeyboardEvent, path: Seg[], type: ValueType, rename: boolean): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.closest?.("input, textarea")) return false;
  const last = path[path.length - 1];
  if (e.key === "Delete") { if (path.length) requestOp("delete", { path, type, key: last }); }
  else if (e.key === "F2" && rename) { if (typeof last === "string") requestOp("renameKey", { path, type, key: last }); }
  else if (e.key !== "Insert") return false;
  else if (type === "object" || type === "array") requestOp(type === "object" ? "addProperty" : "addItem", { path, type, key: last ?? null });
  else if (path.length === 1) requestOp("addTop", { path: [], type: rootTypeOf(path, type), key: null });
  else if (path.length > 1) {
    const parent = path.slice(0, -1), object = typeof last === "string";
    requestOp(object ? "addProperty" : "addItem", { path: parent, type: object ? "object" : "array", key: parent[parent.length - 1] });
  }
  e.preventDefault();
  return true;
}

function opFromMenu(op: OpName, ctx: OpContext): void {
  const last = (p: typeof ctx.path) => (p.length ? p[p.length - 1] : null);
  const target: OpTarget =
    op === "addTop" ? { path: [], type: ctx.rootType, key: null }
    : op === "addRow" ? { path: ctx.path.slice(0, -1), type: "array", key: last(ctx.path.slice(0, -1)), ...(ctx.cols ? { cols: ctx.cols } : {}) }
    : { path: ctx.path, type: ctx.nodeType, key: last(ctx.path) };
  requestOp(op, target, ctx.v);
}

/** The host changed the file's structure (an operation, or its undo/redo): the worker applies it; open editors follow their node. */
function applied(op: TreeOp): void {
  toWorker({ t: "apply", op });
  const e = panelEdit.peek();
  if (e) {
    const p = shiftPath(e.path, op);
    if (p === null) { panelEdit.value = null; showNote("The value you were editing was deleted."); }
    // A table cell editor sits on a view row that may have moved: it closes, as when sorting.
    else if (p !== e.path && p.some((s, i) => s !== e.path[i])) panelEdit.value = e.cell?.in === "table" ? null : { ...e, path: p };
  }
  if (hitAt) hitAt = shiftPath(hitAt, op);
  resultsChanged();
}

/** The data changed: text-search hits come updated from the worker (keep the selected one); JSONPath runs again. */
function resultsChanged(): void {
  if (!lastQuery || !hits.peek()) return;
  if (lastQuery.mode !== "jsonpath") { rerun.keepSelection = true; return; }
  if (view.peek() === "results") rerunQuery(); else hitsStale.value = true;
}

effect(() => { if (view.value === "results" && hitsStale.peek()) { hitsStale.value = false; untracked(rerunQuery); } });

let noteTimer: ReturnType<typeof setTimeout> | undefined;
export function showNote(text: string): void {
  note.value = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { note.value = null; }, 4000);
}

/** Run a search/regex/JSONPath query in the current mode; an empty query clears the results. */
export function runQuery(q: string): void {
  if (!q) return clearQuery();
  lastQuery = { mode: queryMode.peek(), q };
  rerun.keepSelection = false; // a new query starts at the top
  hitCursor = -1;
  hitAt = null;
  queryReq = ++nextReq;
  batch(() => { view.value = "results"; searching.value = true; hitPattern.value = matchPattern(queryMode.peek(), q); });
  toWorker({ t: "query", req: queryReq, mode: queryMode.peek(), q });
}

/** After a reload: the last query again, on the new content, without switching views. Nothing when no results are shown. */
export function rerunQuery(): void {
  if (!lastQuery || !hits.peek()) return;
  queryReq = ++nextReq;
  rerun.keepSelection = true;
  searching.value = true;
  toWorker({ t: "query", req: queryReq, mode: lastQuery.mode, q: lastQuery.q });
}

/** Drop the results (and any answer still on its way); the results view falls back to the tree. */
export function clearQuery(): void {
  lastQuery = null;
  hitCursor = -1;
  hitAt = null;
  hitsStale.value = false;
  toWorker({ t: "forgetQuery" });
  queryReq = ++nextReq;
  batch(() => {
    hits.value = null;
    queryError.value = null;
    searching.value = false;
    if (view.peek() === "results") view.value = "tree";
  });
}

export function focusQuery(mode: QueryMode): void {
  queryMode.value = mode;
  const input = document.getElementById("query") as HTMLInputElement | null;
  input?.focus();
  input?.select();
}

/** Select `path` in the tree (expanding its ancestors) and show the tree. */
export function reveal(path: Seg[]): void {
  view.value = "tree";
  toWorker({ t: "reveal", path });
}

/** Show listed hit `i` in the tree; F3 / Shift+F3 go on from it. */
export function revealHit(i: number): void {
  const h = hits.peek()?.items[i];
  if (!h) return;
  hitCursor = i;
  hitAt = h.path;
  resultSel.value = i;
  reveal(h.path);
}

/** F3 (`dir` 1) / Shift+F3 (-1): the next / previous listed hit, around the ends, with a note of where it is. */
export function nextHit(dir: 1 | -1): void {
  const list = hits.peek(), n = list?.items.length ?? 0;
  if (!list || !n) return showNote("No search results. Search first (Ctrl+F).");
  if (hitsStale.peek()) {
    hitsStale.value = false;
    rerunQuery();
    return showNote("Updating the matches after the change. Press F3 again.");
  }
  const i = hitCursor < 0 ? (dir > 0 ? 0 : n - 1) : (hitCursor + dir + n) % n;
  revealHit(i);
  showNote(list.capped ? `Match ${i + 1} of the first ${n} (${list.total} found)` : `Match ${i + 1} of ${n}`);
}

/** What "Table" would show: the selected array, else a tabular root, else null (Table disabled). Reactive. */
export function tableTarget(): Seg[] | null {
  const crumbs = selectedPath.value, last = crumbs[crumbs.length - 1];
  if (!pathPending.value && last?.index === selected.value && last.row.type === "array" && last.row.childCount > 0) {
    return crumbs.map((c) => segOf(c.row)).filter((s): s is Seg => s !== null);
  }
  return tabularRoot.value ? [] : null;
}

export function showTable(): void {
  const path = untracked(tableTarget);
  if (!path) return;
  // The worker keeps one table: reopening the same one keeps its sort and filters.
  if (JSON.stringify(table.peek()?.path) === JSON.stringify(path)) view.value = "table";
  else toWorker({ t: "table", path });
}

/** Ask for the visible table rows; replies to older requests are ignored. The worker needs `table` first. */
export function requestTableWindow(start: number, end: number): void {
  tableReq = ++nextReq;
  toWorker({ t: "tableRows", req: tableReq, start, end, sort: tableSort.peek(), filters: tableFilters.peek() });
}

/** The value the panel follows: the selected tree row, table cell (or row) or search result. Reactive. */
export function valueTarget(): CopyTarget | null {
  switch (view.value) {
    case "tree": return total.value ? { index: selected.value } : null;
    case "results": {
      const items = hits.value?.items ?? [], h = items[Math.min(resultSel.value, items.length - 1)];
      return h ? { path: h.path } : null;
    }
    case "table": {
      const t = table.value, r = tableCache.value.get(Math.min(tableSel.value, tableCount.value - 1)), col = tableCol.value;
      return t && r ? (col === null ? { path: t.path.concat(r.source) } : { path: t.path.concat(r.source), col }) : null;
    }
  }
}

/** Ask for the value the panel shows; replies to older requests are ignored. */
export function requestValue(target: CopyTarget): void {
  valueReq = ++nextReq;
  toWorker({ t: "value", req: valueReq, ...target });
}

/** Ask for the rows of the visible window; replies to older window requests are ignored. */
export function requestWindow(start: number, end: number): void {
  windowReq = ++nextReq;
  toWorker({ t: "rows", req: windowReq, start, end });
}

export function select(index: number): void {
  selected.value = Math.max(0, Math.min(index, total.peek() - 1));
}

export function toggle(index: number, expand: boolean, deep = false): void {
  toWorker({ t: "toggle", index, expand, deep });
}

export function deepExpand(index: number): void {
  if ((stats.peek()?.bytes ?? 0) > LARGE_BYTES) confirmDeep.value = index;
  else toggle(index, true, true);
}

/** Path segment of a row; JSONL top-level rows show the line number as key, the segment is the array index. */
export function segOf(row: Row): Seg | null {
  return kind.peek() === "jsonl" && row.depth === 0 && typeof row.key === "number" ? row.key - 1 : row.key;
}

// The worker walks the tree. Callers check `version` afterwards: a `changed` before the reply makes it stale.
function ancestorsOf(index: number): Promise<Crumb[]> {
  const req = ++nextReq;
  toWorker({ t: "ancestors", req, index });
  return new Promise((r) => pending.set(req, (rows) => r(rows.map((row) => ({ index: row.index, row })))));
}

/** Select the parent of row `index`; false (no-op) at the top level or if the selection moved meanwhile. */
export async function selectParent(index: number): Promise<boolean> {
  const gen = version.peek(), chain = await ancestorsOf(index);
  if (chain.length < 2 || gen !== version.peek() || selected.peek() !== index) return false;
  select(chain[chain.length - 2].index);
  return true;
}

let walk = 0;
async function resolvePath(index: number): Promise<void> {
  const token = ++walk, gen = version.peek();
  const out = await ancestorsOf(index);
  if (token === walk && gen === version.peek()) batch(() => { selectedPath.value = out; pathPending.value = false; });
}

effect(() => {
  const i = selected.value;
  void version.value;
  if (total.value === 0) return;
  // Show the new row at once; its ancestors follow when the walk finishes.
  const cur = selectedPath.peek();
  if (cur[cur.length - 1]?.index !== i) {
    const row = rowCache.peek().get(i);
    batch(() => { selectedPath.value = row ? [{ index: i, row }] : []; pathPending.value = true; });
  }
  void resolvePath(i);
});

// The deep-expand confirm bar belongs to the tree.
effect(() => { if (view.value !== "tree") confirmDeep.value = null; });

export const PLACE_DELAY_MS = 500;

/**
 * Keeps the host's copy of the place up to date: PLACE_DELAY_MS after the selection, view, table, rows or content last
 * changed, asks the worker for it (its answer goes on to the host). No answer without a tree (a file that failed to
 * parse), so a good place saved before stays. Returns the stop function.
 */
export function savePlaces(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = effect(() => {
    void [selected.value, view.value, table.value, total.value, version.value];
    if (!stats.value) return;
    clearTimeout(timer);
    timer = setTimeout(() => toWorker({ t: "place", selected: selected.peek() }), PLACE_DELAY_MS);
  });
  return () => { stop(); clearTimeout(timer); };
}

function goToPaths(paths: Seg[][]): void {
  view.value = "tree";
  toWorker({ t: "goTo", paths });
}

/** The path bar: a typed path goes where Ctrl+G would take it. Returns Ctrl+G's message for an invalid path. */
export function goToTyped(text: string): string | null {
  const paths = pathsOf(text);
  if (!Array.isArray(paths)) return paths.error;
  goToPaths(paths);
  return null;
}

/** Export CSV: the table's rows as it shows them (its sort and filters), written by the worker. */
/** The path of the table being exported (its file name comes from it), while the worker writes the CSV. */
let exporting: Seg[] | null = null;

export function exportCsv(): void {
  const t = table.peek();
  if (view.peek() !== "table" || !t) return showNote("Show a table to export it as CSV.");
  if (exporting) return; // one at a time: a double click must not build it twice or ask twice where to save
  exporting = t.path;
  // Shown until the CSV arrives (cleared then), not on the usual timer: a large table takes a moment.
  clearTimeout(noteTimer);
  note.value = "Preparing CSV…";
  toWorker({ t: "exportCsv", sort: tableSort.peek(), filters: tableFilters.peek() });
}

/** The Flatten toggle: the same table with nested objects as columns, or not (its selection and what still fits stay). */
export function toggleFlat(): void {
  const t = table.peek();
  // One at a time: a second click before the answer would read the old state.
  if (!t || flatAsked !== null) return;
  flatAsked = !t.flat;
  toWorker({ t: "table", path: t.path, flat: flatAsked, keep: true });
}
