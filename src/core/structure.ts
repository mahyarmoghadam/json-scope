import { minifyJson, type TextEdit } from "./edit";
import { container, locate, type Member } from "./scan";
import type { JsonKind, Seg } from "./types";

/**
 * Text edits that change the shape of a document: delete a member, rename a key, add a member at the end of a container.
 * Only the touched spot changes (with exactly one separating comma); the rest of the file stays as it is.
 * null: nothing (suitable) at the path. A Refusal carries the message for the user.
 */
export type Refusal = { refused: string };

const twice = (key: string): Refusal => ({ refused: `This object has "${key}" twice. Edit it as text.` });
const exists = (key: string): Refusal => ({ refused: `"${key}" already exists in this object.` });
const isWs = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;

/** An array-index-like key ("0", "10"): JavaScript lists these first, in numeric order, whatever their place in the file. */
const isIndexKey = (k: string) => /^(0|[1-9]\d{0,9})$/.test(k) && Number(k) < 4294967295;

/**
 * The position of `key` among `keys` (file order, first occurrence; the parsed object's key order follows from it)
 * in the order the worker's object has them: index-like keys first by number, then the others in file order.
 */
export function jsIndex(keys: Iterable<string>, key: string): number {
  const all = [...keys], ints = all.filter(isIndexKey).sort((a, b) => Number(a) - Number(b));
  return (isIndexKey(key) ? ints : [...ints, ...all.filter((k) => !isIndexKey(k))]).indexOf(key);
}

export function deleteEdit(text: string, kind: JsonKind, path: Seg[]): { edit: TextEdit; index: number; key?: string; valueText: string } | Refusal | null {
  if (!path.length) return null;
  const l = locate(text, kind, path);
  if (!l) return null;
  const last = path[path.length - 1], key = typeof last === "string" ? last : undefined;
  if (l.duplicate) return twice(last as string);
  const valueText = text.slice(l.offset, l.offset + l.length), m = l.member;
  let from: number, to: number;
  if (kind === "jsonl" && path.length === 1) [from, to] = [m.start, m.end]; // the line with its line break
  else if (l.next) [from, to] = [m.start, l.next.start]; // the member, its comma and the space before the next one
  else if (l.prev) [from, to] = [l.prev.end, m.end]; // the last one: the comma after the previous member, and it
  else [from, to] = [l.open + 1, l.close]; // the only one: the container becomes {} / []
  const index = key !== undefined && l.keys ? jsIndex(l.keys, key) : l.index;
  return { edit: { offset: from, length: to - from, content: "" }, index, ...(key !== undefined ? { key } : {}), valueText };
}

/** `index`: where the key is in the object's key order after the rename; `was`: before (see jsIndex). */
export function renameEdit(text: string, kind: JsonKind, path: Seg[], to: string): (TextEdit & { index: number; was: number }) | Refusal | null {
  const from = path[path.length - 1];
  if (typeof from !== "string") return null;
  const l = locate(text, kind, path);
  if (!l) return null;
  if (l.duplicate) return twice(from);
  const m = l.member;
  if (to !== from && l.keys?.has(to)) return exists(to);
  const keys = [...l.keys!], index = jsIndex(keys.map((k) => (k === from ? to : k)), to), was = jsIndex(keys, from);
  return { offset: m.keyStart, length: m.keyEnd - m.keyStart, content: to === from ? text.slice(m.keyStart, m.keyEnd) : JSON.stringify(to), index, was };
}

/** Adds `json` (one line, as typed) at the end of the container at `parent`, as `key` for an object. */
export function insertEdit(text: string, kind: JsonKind, parent: Seg[], key: string | undefined, json: string): { edit: TextEdit; index: number } | Refusal | null {
  const value = json.trim(), eol = text.includes("\r\n") ? "\r\n" : "\n";
  const c = container(text, kind, parent);
  if (!c) return null;
  if (kind === "jsonl" && !parent.length) {
    if (key !== undefined) return null;
    // A new last line, compact like JSONL lines are; the file keeps (or keeps not having) its final line break.
    const line = minifyJson(value), content = text === "" ? line : text.endsWith("\n") ? line + eol : eol + line;
    return { edit: { offset: text.length, length: 0, content }, index: c.count };
  }
  if ((c.keys !== null) !== (key !== undefined)) return null;
  if (key !== undefined && c.keys!.has(key)) return exists(key);
  const sep = c.last && c.last.keyStart >= 0 ? text.slice(c.last.keyEnd, c.last.valueStart) : null;
  if (c.last) {
    // After the last member, with the separator the members use (same line or a new line with their indent).
    const member = key !== undefined ? JSON.stringify(key) + sep + value : value;
    return { edit: { offset: c.last.end, length: 0, content: "," + leadOf(text, c.last) + member }, index: key !== undefined ? jsIndex([...c.keys!, key], key) : c.count };
  }
  const inner = { offset: c.open + 1, length: c.close - c.open - 1 };
  if (kind === "jsonl" || !multiLine(text)) {
    const member = key !== undefined ? JSON.stringify(key) + ":" + value : value;
    return { edit: { ...inner, content: member }, index: 0 };
  }
  // An empty container in a multi-line file opens up: the parent's indent plus one indent unit.
  const lineStart = text.lastIndexOf("\n", c.open - 1) + 1, indent = /^[ \t]*/.exec(text.slice(lineStart, c.open))![0];
  const member = key !== undefined ? JSON.stringify(key) + ": " + value : value;
  return { edit: { ...inner, content: eol + indent + indentUnit(text) + member + eol + indent }, index: 0 };
}

/** The whitespace before `m` (after the comma or bracket in front of it). */
function leadOf(text: string, m: Member): string {
  let i = m.start;
  while (i > 0 && isWs(text.charCodeAt(i - 1))) i--;
  return text.slice(i, m.start);
}

/** The file has a line break before its last non-blank character. */
export function multiLine(text: string): boolean {
  let end = text.length;
  while (end > 0 && isWs(text.charCodeAt(end - 1))) end--;
  const nl = text.indexOf("\n");
  return nl >= 0 && nl < end;
}

/** The indent of the first indented line (one level, in a formatted file); two spaces if there is none. */
export function indentUnit(text: string): string {
  return /\n([ \t]+)\S/.exec(text)?.[1] ?? "  ";
}
