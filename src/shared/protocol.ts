// Types only: the extension host imports this type-only (ruling R7).
import type { ExplainedError, HitList, JsonKind, Row, Seg, Stats } from "../core/types";

export type ToWorker =
  | { t: "load"; bytes: ArrayBuffer; kind: JsonKind }
  | { t: "rows"; req: number; start: number; end: number }
  | { t: "toggle"; index: number; expand: boolean; deep?: boolean }
  | { t: "reveal"; path: Seg[] }
  | { t: "ancestors"; req: number; index: number }
  | { t: "query"; req: number; mode: "search" | "regex" | "jsonpath"; q: string }
  | ({ t: "copy"; what: CopyWhat } & CopyTarget)
  | { t: "table"; path: Seg[] } // [] = root
  | { t: "tableRows"; req: number; start: number; end: number; sort: { col: string; dir: 1 | -1 } | null; filters: Record<string, string> };
export type FromWorker =
  | { t: "loaded"; stats: Stats; total: number; tabularRoot: boolean }
  | { t: "parseError"; error: ExplainedError; stats: Stats }
  | { t: "rows"; req: number; start: number; rows: Row[]; total: number }
  | { t: "ancestors"; req: number; rows: Row[] } // root-first ancestors, then the row itself
  | { t: "warn"; message: string }
  | { t: "changed"; total: number; focus?: number }
  | { t: "results"; req: number; hits: HitList } | { t: "queryError"; req: number; message: string }
  | { t: "copyText"; text: string }
  | { t: "tableMeta"; path: Seg[]; columns: string[]; count: number }
  | { t: "tableRows"; req: number; start: number; count: number; cells: string[][]; sourceIndex: number[] };
// host <-> webview
export type ToWebview = { t: "file"; bytes: Uint8Array; kind: JsonKind; defaultView: "auto" | "tree" | "table" } | { t: "tooLarge"; bytes: number } | { t: "error"; message: string } | { t: "command"; name: "search" | "jsonpath" | "tree" | "table" } | ({ t: "copyRow"; what: CopyWhat } & CopyTarget);
export type CopyWhat = "path" | "jspath" | "value" | "key";
/** A tree row by index; or a value by path (search result), optionally a table cell's column of the element there. */
export type CopyTarget = { index: number } | { path: Seg[]; col?: string };
export type FromWebview = { t: "ready" } | { t: "copy"; text: string } | { t: "openAsText"; line?: number; column?: number } | { t: "stats"; stats: Stats } | { t: "warn"; message: string };
