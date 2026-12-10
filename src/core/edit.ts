import { locate, rootSpan } from "./scan";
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

/**
 * The edit that puts `json` (one valid JSON value) at `path` in the file `text`, leaving the rest of the file as it is;
 * null if nothing is at `path`. A value that was on one line stays on one line; a multi-line one is indented to fit.
 */
export function editAt(text: string, kind: JsonKind, path: Seg[], json: string): TextEdit | null {
  if (kind === "jsonl" && typeof path[0] !== "number") return null;
  const at = kind === "json" && !path.length ? rootSpan(text) : locate(text, kind, path);
  if (!at) return null;
  const old = text.slice(at.offset, at.offset + at.length);
  let content: string;
  // A whole JSONL line is replaced as text: it may be an invalid line that does not parse.
  if (kind === "jsonl" || !old.includes("\n")) content = minifyJson(json);
  else {
    const lineStart = text.lastIndexOf("\n", at.offset - 1) + 1, indent = /^[ \t]*/.exec(text.slice(lineStart, at.offset))![0];
    content = json.trim().split(/\r?\n/).join((text.includes("\r\n") ? "\r\n" : "\n") + indent);
  }
  return { offset: at.offset, length: at.length, content };
}

export const applyEdit = (text: string, e: TextEdit): string => text.slice(0, e.offset) + e.content + text.slice(e.offset + e.length);
