import { lineAt, ownCopy } from "./document";
import type { TextEdit } from "./edit";
import type { TreeOp } from "./ops";
import { formatJsonPath } from "./path";
import { deleteEdit, insertEdit, renameEdit, type Refusal } from "./structure";
import type { JsonKind, Seg } from "./types";

/** A delete, rename or add, as the host asks for it. */
export type ChangeRequest =
  | { k: "delete"; path: Seg[] }
  | { k: "rename"; path: Seg[]; to: string }
  | { k: "insert"; parent: Seg[]; key?: string; json: string };

/**
 * A structural change worked out on the text: the text edit, the node's path (after the change), the undo label, and
 * the worker's operation and its inverse. `id`: the undo record's id (the worker keeps a removed value under it).
 */
export interface Change { edit: TextEdit; path: Seg[]; label: string; op: TreeOp; inverse: TreeOp }

/** null: nothing (suitable) at the path. */
export function structuralChange(text: string, kind: JsonKind, req: ChangeRequest, id: number): Change | Refusal | null {
  if (req.k === "delete") {
    const { path } = req, d = deleteEdit(text, kind, path);
    if (!d || "refused" in d) return d;
    const line = kind === "jsonl" && path.length === 1 ? lineAt(text, d.edit.offset) : undefined;
    return {
      edit: d.edit, path, label: `Delete ${formatJsonPath(path)}`, op: { k: "remove", path, id },
      inverse: { k: "insert", parent: path.slice(0, -1), index: d.index, ...(d.key !== undefined ? { key: d.key } : {}), json: ownCopy(d.valueText), id, ...(line ? { line } : {}) },
    };
  }
  if (req.k === "rename") {
    const { path, to } = req, from = path[path.length - 1] as string, e = renameEdit(text, kind, path, to);
    if (!e || "refused" in e) return e;
    const parent = path.slice(0, -1);
    return {
      edit: e, path: [...parent, to], label: `Rename ${formatJsonPath(path)} to ${JSON.stringify(to)}`,
      op: { k: "rename", parent, from, to, index: e.index }, inverse: { k: "rename", parent, from: to, to: from, index: e.was },
    };
  }
  const { parent, key, json } = req, e = insertEdit(text, kind, parent, key, json);
  if (!e || "refused" in e) return e;
  const at = [...parent, key ?? e.index];
  return {
    edit: e.edit, path: at, label: `Add ${formatJsonPath(at)}`,
    op: { k: "insert", parent, index: e.index, ...(key !== undefined ? { key } : {}), json: json.trim(), id }, inverse: { k: "remove", path: at, id },
  };
}
