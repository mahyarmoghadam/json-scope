// Types only: the extension host imports this type-only (ruling R7).
import type { TreeOp } from "../core/ops";
import type { Place } from "../core/places";
import type { ExplainedError, HitList, JsonKind, Row, Seg, Shown, Stats, ValueType } from "../core/types";

export type ToWorker =
  // `keep`: the file changed on disk; re-expand what was open and select the same node (by path) in the new content.
  // `selected` -1: the webview does not know (an earlier load is still on its way); keep the last kept selection.
  // `place`: a file opened again: expand what was open then and select the same node (see core/places).
  | { t: "load"; bytes: ArrayBuffer; kind: JsonKind; keep?: { selected: number }; place?: { open: Seg[][]; sel: Seg[] | null } }
  | { t: "place"; selected: number } // what to remember: answered with `place`
  | { t: "rows"; req: number; start: number; end: number }
  | { t: "toggle"; index: number; expand: boolean; deep?: boolean }
  | { t: "reveal"; path: Seg[] }
  | { t: "goTo"; paths: Seg[][] } // Go to Path: the readings of a typed path, in order (see core/path goTo)
  | { t: "ancestors"; req: number; index: number }
  | { t: "query"; req: number; mode: "search" | "regex" | "jsonpath"; q: string }
  | { t: "forgetQuery" } // the search was closed: changes no longer update its results
  | ({ t: "copy"; what: CopyWhat } & CopyTarget)
  | ({ t: "value"; req: number; edit?: true } & CopyTarget) // for the value panel; `edit`: up to EDIT_MAX chars, not PANEL_MAX
  | ({ t: "open" } & CopyTarget) // the whole value, in an editor tab
  // The file now has `json` at `path`: update the tree. `line`: a whole JSONL line (1-based), which may be invalid (an undo).
  | { t: "edit"; path: Seg[]; json: string; line?: number }
  // The file had a structural change (delete, rename, add, or its undo): update the data, tree, table and search hits.
  | { t: "apply"; op: TreeOp }
  | { t: "table"; path: Seg[]; flat?: boolean; keep?: true } // [] = root; flat: nested objects as columns; keep: echoed in tableMeta
  | { t: "tableRows"; req: number; start: number; end: number; sort: { col: string; dir: 1 | -1 } | null; filters: Record<string, string> }
  // Export CSV: the open table's rows in this sort and with these filters (the ones it shows).
  | { t: "exportCsv"; sort: { col: string; dir: 1 | -1 } | null; filters: Record<string, string> };
export type FromWorker =
  | { t: "loaded"; stats: Stats; total: number; tabularRoot: boolean; keep?: true; focus?: number } // `keep`: a keep-load; `focus`: the kept or placed selection
  | { t: "parseError"; error: ExplainedError; stats: Stats }
  | { t: "rows"; req: number; start: number; rows: Row[]; total: number }
  | { t: "ancestors"; req: number; rows: Row[] } // root-first ancestors, then the row itself
  | { t: "warn"; message: string }
  | { t: "place"; open: Seg[][]; sel: Seg[] | null } // expanded containers (pre-order, at most MAX_OPEN), the selected node
  // `tableFocus`: the open table's selected row (view position) after an apply; `hidden`: an added row is filtered out.
  // `applied`: the answer to an `apply` (the webview's one-operation-at-a-time gate waits for it).
  // `note`: for the user (Go to Path: what is missing).
  | { t: "changed"; total: number; focus?: number; tableFocus?: number; hidden?: true; applied?: true; note?: string }
  | { t: "results"; req: number; hits: HitList } | { t: "queryError"; req: number; message: string }
  | { t: "copyText"; text: string }
  | { t: "value"; req: number; path: Seg[]; shown: Shown | null } // null: nothing there (e.g. a table cell without that key)
  | { t: "openText"; text: string; json: boolean }
  // `keep`: the same table after a change (new path or columns): keep its sort, filters and selection.
  | { t: "tableMeta"; path: Seg[]; columns: string[]; count: number; keep?: true; flat?: true }
  | { t: "tableRows"; req: number; start: number; count: number; cells: string[][]; types: (ValueType | "")[][]; sourceIndex: number[] }
  | { t: "csv"; bytes: Uint8Array; rows: number }
  | { t: "csvError"; message: string };
// host <-> webview
// `keep`: the file changed on disk; reload it keeping the view, selection, table state and search.
// `place`: the first load of a file opened before: where the user was then.
export type ToWebview = { t: "file"; bytes: Uint8Array; kind: JsonKind; defaultView: "auto" | "tree" | "table"; keep?: true; place?: Place } | { t: "tooLarge"; bytes: number } | { t: "error"; message: string } | { t: "command"; name: "search" | "jsonpath" | "tree" | "table" | "nextMatch" | "previousMatch" | "shortcuts" | "exportCsv" } | { t: "goTo"; paths: Seg[][] } | ({ t: "copyRow"; what: CopyWhat } & CopyTarget)
  // `undo`: from undo/redo, so an editor open in the webview stays open. `line`: a whole JSONL line (see ToWorker edit).
  // `op`: a structural change (delete, rename, add, or its undo/redo) for the worker to apply; `path`, `json` then unused.
  | { t: "edited"; path: Seg[]; json: string; undo?: true; line?: number; op?: TreeOp } | { t: "editError"; message: string }
  // From the context menu (the `data-vscode-context` of the row it was opened on); `opDone`: an operation was cancelled or refused.
  | { t: "opRequest"; op: OpName; ctx: OpContext } | { t: "opDone" };
export type OpName = "delete" | "renameKey" | "addProperty" | "addItem" | "addTop" | "deleteRow" | "addRow";
/** The node an operation is on (addProperty/addItem/addTop/addRow: the container). `cols`: the table's columns (addRow). */
export type OpTarget = { path: Seg[]; type: ValueType; key: Seg | null; cols?: string[] };
/**
 * What rows, results and table rows put in `data-vscode-context` for the menu's `when` clauses and commands.
 * `member`: an object member (Rename); `top`: a top-level node (Add at Top Level); `v`: the webview's `version` when drawn.
 */
export type OpContext = {
  webviewSection: string; index?: number; path: Seg[]; nodeType: ValueType; member: boolean; top: boolean; canDelete: boolean;
  rootType: "object" | "array"; v: number; cols?: string[]; jsonl?: boolean; // jsonl: Add Line… instead of Add at Top Level…
};
export type CopyWhat = "path" | "jspath" | "value" | "key";
/** A tree row by index; or a value by path (search result), optionally a table cell's column of the element there. */
export type CopyTarget = { index: number } | { path: Seg[]; col?: string };
export type FromWebview = { t: "ready" } | { t: "place"; place: Place } | { t: "op"; op: OpName; target: OpTarget } | { t: "copy"; text: string } | { t: "exportCsv"; bytes: Uint8Array; rows: number; path: Seg[] } | { t: "openText"; text: string; json: boolean } | { t: "edit"; path: Seg[]; json: string } | { t: "openAsText"; line?: number; column?: number } | { t: "stats"; stats: Stats } | { t: "warn"; message: string }
  | { t: "save" }; // Ctrl+S in an open editor, after its edit was applied
