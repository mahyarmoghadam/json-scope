import { minifyJson, type TextEdit } from "./edit";
import { container, locate, skipComment, type Member } from "./scan";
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
  let from: number, to: number, content = "";
  const before = l.prev ? l.prev.end : l.open + 1, after = l.next ? l.next.start : l.close;
  if (kind === "jsonl" && path.length === 1) [from, to] = [m.start, m.end]; // the line with its line break
  // JSONC: keep others' comments. Only the gaps around the member: a "//" in its own strings is not a comment.
  else if (commentsIn(text, before, m.start).length || commentsIn(text, m.end, after).length) {
    [from, to] = ownedSpan(text, before, m);
    {
      // Its comma can be on a later line (after a // comment): it goes too, what lies between stays.
      let k = m.end;
      while (k < after && text.charCodeAt(k) !== 44) { const e = skipComment(text, k); k = e > k ? e : k + 1; }
      if (k >= to && k < after) [content, to] = [text.slice(to, k), k + 1];
    }
  }
  else if (l.next) [from, to] = [m.start, l.next.start]; // the member, its comma and the space before the next one
  else if (l.prev) [from, to] = [l.prev.end, m.end]; // the last one: the comma after the previous member, and it
  else [from, to] = [l.open + 1, l.close]; // the only one: the container becomes {} / []
  const index = key !== undefined && l.keys ? jsIndex(l.keys, key) : l.index;
  return { edit: { offset: from, length: to - from, content }, index, ...(key !== undefined ? { key } : {}), valueText };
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
  let sep = c.last && c.last.keyStart >= 0 ? text.slice(c.last.keyEnd, c.last.valueStart) : null;
  if (sep?.includes("/")) sep = ": "; // JSONC: a comment between the last key and its value is not copied
  if (c.last) {
    // After the last member, with the separator the members use (same line or a new line with their indent).
    const member = key !== undefined ? JSON.stringify(key) + sep + value : value;
    const index = key !== undefined ? jsIndex([...c.keys!, key], key) : c.count;
    const t = trailOf(text, c.last.end);
    if (t.comments) {
      // JSONC: the new member after the comments on the last member's line, on a new line after a // comment; a comma
      // right after the last member if it has none, one after the new member if it had one (trailing comma).
      let lead = leadOf(text, c.last);
      if (t.line && !lead.includes("\n")) lead = eol + /^[ \t]*/.exec(text.slice(lineStartOf(text, c.last.start)))![0];
      if (t.comma >= 0) return { edit: { offset: t.end, length: 0, content: lead + member + "," }, index };
      return { edit: { offset: c.last.end, length: t.end - c.last.end, content: "," + text.slice(c.last.end, t.end) + lead + member }, index };
    }
    return { edit: { offset: c.last.end, length: 0, content: "," + leadOf(text, c.last) + member }, index };
  }
  const inside = commentsIn(text, c.open + 1, c.close);
  if (inside.length) {
    // JSONC: an empty container holding a comment keeps it; the member goes after the last one.
    const end = inside[inside.length - 1];
    if (kind === "jsonl" || !multiLine(text)) return { edit: { offset: end, length: 0, content: " " + (key !== undefined ? JSON.stringify(key) + ":" + value : value) }, index: 0 };
    const lineStart = text.lastIndexOf("\n", c.open - 1) + 1, indent = /^[ \t]*/.exec(text.slice(lineStart, c.open))![0];
    return { edit: { offset: end, length: 0, content: eol + indent + indentUnit(text) + (key !== undefined ? JSON.stringify(key) + ": " + value : value) }, index: 0 };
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

/** The comments in text[from, to), a stretch between tokens (whitespace, commas, comments): start, end pairs. */
function commentsIn(text: string, from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i < to; i++) {
    if (text.charCodeAt(i) !== 47) continue;
    const e = skipComment(text, i);
    if (e > i) { out.push(i, e); i = e - 1; }
  }
  return out;
}

/**
 * After a member ending at `end`, on its line: its comma (-1 if none) and the comments it owns, `end` past them and the
 * spaces after. Comments before the comma are its own; those after it only if they end the line (else they belong to
 * the next member on that line). `line`: the last owned comment is a // comment.
 */
function trailOf(text: string, end: number): { comma: number; comments: boolean; line: boolean; end: number } {
  let j = end, comma = -1, own = false, after = false, line = false, afterComma = -1;
  const spaces = () => { while (text.charCodeAt(j) === 32 || text.charCodeAt(j) === 9) j++; };
  for (;;) {
    spaces();
    if (comma < 0 && text.charCodeAt(j) === 44) { comma = j++; spaces(); afterComma = j; continue; }
    const e = skipComment(text, j);
    if (e === j) break;
    line = text.charCodeAt(j + 1) === 47;
    if (comma < 0) own = true; else after = true;
    j = e;
  }
  const c = text.charCodeAt(j);
  if (after && !(j >= text.length || c === 10 || c === 13)) return { comma, comments: own, line: false, end: afterComma };
  return { comma, comments: own || after, line, end: j };
}

const lineStartOf = (text: string, i: number) => text.lastIndexOf("\n", i - 1) + 1;
const blankTo = (text: string, from: number, to: number) => /^[ \t]*$/.test(text.slice(from, to));

/**
 * JSONC: what deleting member `m` removes, so that comments it does not own stay. It owns the comments on lines of
 * their own directly above it (no blank line between) and those after it (and its comma) on the line where it ends.
 * A member on lines of its own goes with those whole lines; one sharing a line goes alone (with its comma and comments).
 * `before`: where the previous member ends (or after the open bracket); comments are found scanning forward from there.
 */
function ownedSpan(text: string, before: number, m: Member): [number, number] {
  const t = trailOf(text, m.end), ls = lineStartOf(text, m.start);
  const c = text.charCodeAt(t.end), nl = c === 10 ? t.end + 1 : c === 13 && text.charCodeAt(t.end + 1) === 10 ? t.end + 2 : -1;
  if (!blankTo(text, ls, m.start) || nl < 0) return [m.start, t.end];
  let from = ls;
  const cs = commentsIn(text, before, ls);
  for (let k = cs.length - 2; k >= 0; k -= 2) {
    const s = cs[k], cls = lineStartOf(text, s);
    if (!/^[ \t]*\r?\n$/.test(text.slice(cs[k + 1], from)) || cls < before || !blankTo(text, cls, s)) break;
    from = cls;
  }
  return [from, nl];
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
