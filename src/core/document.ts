import { editAt } from "./edit";
import type { TreeOp } from "./ops";
import type { JsonKind, Seg } from "./types";

/**
 * One edit of a document's text, kept so it can be undone exactly: `oldText` is what was at `offset` before.
 * `line`: for a whole JSONL line, its 1-based line number in the file (the worker needs it to show an invalid line).
 * `gen`: the document's generation it was made in (undo/redo is refused once the text was re-read from disk).
 * A structural change has `op` (sent to the worker on redo), `inverse` (on undo) and its undo `label`.
 */
export interface EditRecord {
  path: Seg[]; offset: number; oldText: string; newText: string; line?: number; gen: number;
  op?: TreeOp; inverse?: TreeOp; label?: string;
}

/** The edit that puts `json` at `path` in `text` (see editAt); null if nothing is at `path`. */
export function makeEdit(text: string, kind: JsonKind, path: Seg[], json: string, gen = 0): EditRecord | null {
  const e = editAt(text, kind, path, json);
  if (!e) return null;
  const r: EditRecord = { path, offset: e.offset, oldText: text.slice(e.offset, e.offset + e.length), newText: e.content, gen };
  if (kind === "jsonl" && path.length === 1) r.line = lineAt(text, e.offset);
  return r;
}

/** The 1-based line number of `offset` (counted with indexOf: no split of a large text). */
export function lineAt(text: string, offset: number): number {
  let n = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < offset; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

/** `text` with `r` applied ("redo") or taken back ("undo"). Undo/redo run in stack order, so `offset` stays valid. */
export function applyRecord(text: string, r: EditRecord, dir: "redo" | "undo"): string {
  const [from, to] = dir === "redo" ? [r.oldText, r.newText] : [r.newText, r.oldText];
  return text.slice(0, r.offset) + to + text.slice(r.offset + from.length);
}
