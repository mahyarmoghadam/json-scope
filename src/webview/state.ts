import { batch, effect, signal, untracked } from "@preact/signals";
import type { ExplainedError, HitList, JsonKind, Row, Seg, Stats } from "../core/types";
import type { FromWebview, FromWorker, ToWebview, ToWorker } from "../shared/protocol";
import type { Sort } from "./query";

export interface Crumb { index: number; row: Row }

export const total = signal(0);
export const rowCache = signal(new Map<number, Row>());
export const selected = signal(0);
/** Ancestors of the selected row, outermost first, ending with the selected row itself. */
export const selectedPath = signal<Crumb[]>([]);
/** True while the ancestors of the selected row are still being looked up (selectedPath then holds only the row). */
export const pathPending = signal(false);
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

export interface TableRow { cells: string[]; source: number }
/** The table on screen: the array's path and its columns. */
export const table = signal<{ path: Seg[]; columns: string[] } | null>(null);
/** Rows after filtering. */
export const tableCount = signal(0);
export const tableCache = signal(new Map<number, TableRow>());
export const tableSort = signal<Sort>(null);
export const tableFilters = signal<Record<string, string>>({});

/** Over this, deep expand asks first and search runs on Enter only. */
export const LARGE_BYTES = 100 * 1024 * 1024;

let worker: Worker | null = null;
let host: (m: FromWebview) => void = () => {};
let nextReq = 0, windowReq = 0, queryReq = 0, tableReq = 0;
let defaultView: "auto" | "tree" | "table" = "auto";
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
    kind.value = m.kind;
    defaultView = m.defaultView;
    const bytes = m.bytes.slice().buffer; // the host's Uint8Array may be a view: give the worker its own buffer
    worker?.postMessage({ t: "load", bytes, kind: m.kind } satisfies ToWorker, [bytes]);
  } else if (m.t === "tooLarge") tooLarge.value = m.bytes;
  else if (m.t === "error") fail(m.message);
  else if (m.t === "copyRow") toWorker({ ...m, t: "copy" });
  else if (m.t === "command") {
    if (m.name === "tree") view.value = "tree";
    else if (m.name === "table") showTable();
    else focusQuery(m.name);
  }
}

function onWorker(m: FromWorker): void {
  switch (m.t) {
    case "loaded":
      batch(() => { stats.value = m.stats; total.value = m.total; tabularRoot.value = m.tabularRoot; });
      if (defaultView === "table" || (defaultView === "auto" && m.tabularRoot)) toWorker({ t: "table", path: [] });
      return toHost({ t: "stats", stats: m.stats });
    case "parseError":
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
      return batch(() => {
        total.value = m.total;
        rowCache.value = new Map();
        version.value++;
        confirmDeep.value = null; // its row index may have moved
        selected.value = m.focus ?? Math.min(selected.value, Math.max(0, m.total - 1));
      });
    case "warn": return toHost({ t: "warn", message: m.message });
    case "copyText": return toHost({ t: "copy", text: m.text });
    case "results":
      if (m.req === queryReq) batch(() => { hits.value = m.hits; queryError.value = null; searching.value = false; });
      return;
    case "queryError":
      if (m.req === queryReq) batch(() => { hits.value = null; queryError.value = m.message; searching.value = false; });
      return;
    case "tableMeta":
      if (!m.columns.length) {
        showNote("Not a list of objects");
        // The worker replaced (or dropped) its table, so ours is stale. View first: Table reads table.value!.
        return batch(() => { view.value = "tree"; table.value = null; });
      }
      return batch(() => {
        table.value = { path: m.path, columns: m.columns };
        tableCount.value = m.count;
        tableCache.value = new Map();
        tableSort.value = null;
        tableFilters.value = {};
        view.value = "table";
      });
    case "tableRows":
      if (m.req === tableReq) batch(() => {
        tableCount.value = m.count;
        tableCache.value = new Map(m.sourceIndex.map((source, k) => [m.start + k, { cells: m.cells[k], source }]));
      });
      return;
  }
}

let noteTimer: ReturnType<typeof setTimeout> | undefined;
function showNote(text: string): void {
  note.value = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { note.value = null; }, 4000);
}

/** Run a search/regex/JSONPath query in the current mode; an empty query clears the results. */
export function runQuery(q: string): void {
  if (!q) return clearQuery();
  queryReq = ++nextReq;
  batch(() => { view.value = "results"; searching.value = true; });
  toWorker({ t: "query", req: queryReq, mode: queryMode.peek(), q });
}

/** Drop the results (and any answer still on its way); the results view falls back to the tree. */
export function clearQuery(): void {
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
