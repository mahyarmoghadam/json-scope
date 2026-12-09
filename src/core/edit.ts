import { visit, type JSONPath } from "jsonc-parser";
import type { JsonKind, Seg } from "./types";

export interface TextEdit { offset: number; length: number; content: string }

/** Why `json` is not one valid JSON value, or null if it is (only syntax is checked: big numbers are fine). */
export function jsonError(json: string): string | null {
  try {
    JSON.parse(json);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Valid JSON without the whitespace between tokens. */
export const minifyJson = (json: string): string => json.replace(/("(?:[^"\\]|\\.)*")|\s+/g, (_m, s: string | undefined) => s ?? "");

const samePath = (a: JSONPath, b: Seg[]) => a.length === b.length && a.every((s, i) => s === b[i]);

/** Where the value at `path` is in `doc`; with duplicate keys the last one wins, as in JSON.parse. One pass, no syntax tree. */
function locate(doc: string, path: Seg[]): { offset: number; length: number } | null {
  let depth = 0, start = -1, startDepth = -1, found: { offset: number; length: number } | null = null;
  // A value's path length is the container depth it sits at; only then is the (copying) path supplier called.
  const begin = (offset: number, p: () => JSONPath) => {
    if (start < 0 && depth === path.length && samePath(p(), path)) { start = offset; startDepth = depth; }
    depth++;
  };
  const end = (offset: number, length: number) => {
    depth--;
    if (start >= 0 && depth === startDepth) { found = { offset: start, length: offset + length - start }; start = -1; }
  };
  visit(doc, {
    onObjectBegin: (o, _l, _sl, _sc, p) => begin(o, p),
    onArrayBegin: (o, _l, _sl, _sc, p) => begin(o, p),
    onObjectEnd: end,
    onArrayEnd: end,
    onLiteralValue: (_v, o, l, _sl, _sc, p) => {
      if (start < 0 && depth === path.length && samePath(p(), path)) found = { offset: o, length: l };
    },
  });
  return found;
}

/** Offset and text (without its line break) of the n-th non-blank line: JSONL rows count those only (see parseDocument). */
function nthLine(text: string, n: number): [number, string] | null {
  let pos = 0, k = -1;
  for (const line of text.split("\n")) {
    const raw = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (raw.trim() !== "" && ++k === n) return [pos, raw];
    pos += line.length + 1;
  }
  return null;
}

/**
 * The edit that puts `json` (one valid JSON value) at `path` in the file `text`, leaving the rest of the file as it is;
 * null if nothing is at `path`. A value that was on one line stays on one line; a multi-line one is indented to fit.
 */
export function editAt(text: string, kind: JsonKind, path: Seg[], json: string): TextEdit | null {
  let base = 0, doc = text, rest = path;
  if (kind === "jsonl") {
    const line = typeof path[0] === "number" ? nthLine(text, path[0]) : null;
    if (!line) return null;
    [base, doc] = line;
    rest = path.slice(1);
  }
  // A whole JSONL line is replaced as text: it may be an invalid line that does not parse.
  const at = kind === "jsonl" && !rest.length ? { offset: 0, length: doc.length } : locate(doc, rest);
  if (!at) return null;
  const old = doc.slice(at.offset, at.offset + at.length);
  let content: string;
  if (kind === "jsonl" || !old.includes("\n")) content = minifyJson(json);
  else {
    const lineStart = doc.lastIndexOf("\n", at.offset - 1) + 1, indent = /^[ \t]*/.exec(doc.slice(lineStart, at.offset))![0];
    content = json.trim().split(/\r?\n/).join((doc.includes("\r\n") ? "\r\n" : "\n") + indent);
  }
  return { offset: base + at.offset, length: at.length, content };
}

export const applyEdit = (text: string, e: TextEdit): string => text.slice(0, e.offset) + e.content + text.slice(e.offset + e.length);
