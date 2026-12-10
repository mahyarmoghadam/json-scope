import { editAt } from "./edit";
import type { Change } from "./change";
import type { TreeOp } from "./ops";
import type { JsonKind, Seg } from "./types";

/**
 * One edit of a document's text, kept so it can be undone exactly: `oldText` is what was at `offset` before.
 * `line`: for a whole JSONL line, its 1-based line number in the file (the worker needs it to show an invalid line).
 * `gen`: the document's generation it was made in (undo/redo is refused once the text was re-read from disk).
 * A structural change has `op` (sent to the worker on redo), `inverse` (on undo) and its undo `label`.
 * `whole`: Format, Minify or Sort Keys of the whole text (`oldText` is the text before): the view stays as it is
 * ("same": the data did not change) or reloads in place ("reload": the key order changed).
 */
export interface EditRecord {
  path: Seg[]; offset: number; oldText: string; newText: string; line?: number; gen: number;
  op?: TreeOp; inverse?: TreeOp; label?: string; whole?: "same" | "reload";
}

/**
 * `s` as a string of its own. V8 keeps a whole string alive for any slice of it (13+ chars): an undo record holding a
 * slice of the file text would keep that version of the file (up to hundreds of MB) for as long as the record lives.
 * Slicing a concatenation makes V8 flatten it into a new string first, so the result no longer points into the file.
 */
export const ownCopy = (s: string): string => (s.length < 13 ? s : (" " + s).slice(1));

/** The edit that puts `json` at `path` in `text` (see editAt); null if nothing is at `path`. */
export function makeEdit(text: string, kind: JsonKind, path: Seg[], json: string, gen = 0): EditRecord | null {
  const e = editAt(text, kind, path, json);
  if (!e) return null;
  const r: EditRecord = { path, offset: e.offset, oldText: ownCopy(text.slice(e.offset, e.offset + e.length)), newText: ownCopy(e.content), gen };
  if (kind === "jsonl" && path.length === 1) r.line = lineAt(text, e.offset);
  return r;
}

/** The undo record of a structural change (see core/change). */
export function recordOf(text: string, c: Change, gen: number): EditRecord {
  const e = c.edit;
  return {
    path: c.path, offset: e.offset, oldText: ownCopy(text.slice(e.offset, e.offset + e.length)), newText: ownCopy(e.content), gen,
    op: c.op, inverse: c.inverse, label: c.label,
  };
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
