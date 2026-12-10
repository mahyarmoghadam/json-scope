import { indentUnit, multiLine } from "./structure";
import { blankJsonc } from "./jsonc";
import type { JsonKind } from "./types";

/**
 * Format, Minify and Sort Keys on the text itself: every string, number and literal is copied exactly as written (big
 * numbers, `1.50`, escapes, duplicate keys), only the whitespace between them (and, with `sort`, the key order) changes.
 * `indent` null: minified.
 */
export interface Style { indent: string | null; eol: string; sort: boolean }

const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LIT = /true|false|null/y;

/**
 * An open object or array while writing. Sort Keys: an object gathers its members (`parts`: the one being written)
 * and writes them out in key order when it closes.
 */
interface Frame { obj: boolean; keys: string[]; members: string[]; parts: string[] | null }

const VALUE = 0, KEY = 1, COLON = 2, NEXT = 3, DONE = 4;

// A whole JSON string, checked as JSON.parse checks it: no raw control characters, only valid escapes.
// One character per step: `[^…]+` inside the `*` would backtrack exponentially on a string with no closing quote.
const STR = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;

/** The index just past the valid JSON string starting at `i`; -1 if it is not one. */
function stringEnd(text: string, i: number): number {
  STR.lastIndex = i;
  return STR.test(text) ? STR.lastIndex : -1;
}

/**
 * `text` (one JSON value) laid out in `style`; throws "Not valid JSON at line L, column C" on invalid JSON.
 * One pass. Each piece of output replaces a stretch of `text` (a token, or punctuation with the whitespace around it):
 * stretches that stay as they are are copied as one slice, the rest is gathered into 64 KB chunks, so a 100 MB file
 * makes thousands of pieces, not millions. Strings are checked as JSON.parse checks them (an invalid JSONL line is
 * kept as it is). Sort Keys gathers each object's members and writes them in key order.
 */
export function reformat(text: string, style: Style): string {
  const L = text.length, sort = style.sort, nl = style.indent === null ? "" : style.eol, colon = nl ? ": " : ":";
  // Per depth d: what opens a container whose members are at depth d, what separates them, what closes it.
  const opens: string[][] = [[], []], seps: string[] = [], closes: string[][] = [[], []];
  const at = (d: number) => {
    if (seps[d] !== undefined) return;
    const inner = nl + (style.indent ?? "").repeat(d), outer = nl + (style.indent ?? "").repeat(d - 1);
    seps[d] = "," + inner;
    opens[0][d] = "{" + inner; opens[1][d] = "[" + inner;
    closes[0][d] = outer + "}"; closes[1][d] = outer + "]";
  };
  const out: string[] = [], stack: Frame[] = [];
  // Small pieces wait in `batch` and go to `out` joined, about 64 KB at a time.
  const batch: string[] = [];
  let batchLen = 0, runFrom = -1, runTo = -1;
  const toOut = () => { if (batch.length) { out.push(batch.join("")); batch.length = 0; batchLen = 0; } };
  const add = (str: string) => { batch.push(str); if ((batchLen += str.length) > 65536) toOut(); };
  const flushRun = () => {
    if (runFrom < 0) return;
    if (runTo - runFrom > 4096) { toOut(); out.push(text.slice(runFrom, runTo)); }
    else add(text.slice(runFrom, runTo));
    runFrom = -1;
  };
  /** The innermost object gathering its members (Sort Keys), or null. */
  let sink: Frame | null = null;
  /** Output `str` for text[from, to) (null: that text as it is). */
  const emit = (str: string | null, from: number, to: number) => {
    if (sink) { sink.parts!.push(str ?? text.slice(from, to)); return; }
    if (str === null || (to - from === str.length && text.startsWith(str, from))) {
      if (runFrom >= 0 && runTo === from) runTo = to;
      else { flushRun(); runFrom = from; runTo = to; }
    } else { flushRun(); add(str); }
  };
  const sinkOf = () => { for (let k = stack.length - 1; k >= 0; k--) if (stack[k].parts) return stack[k]; return null; };
  const skip = (j: number) => {
    let c = text.charCodeAt(j);
    while (c === 32 || c === 10 || c === 13 || c === 9) c = text.charCodeAt(++j);
    return j;
  };
  let i = 0, state = VALUE;
  const fail = (): never => {
    const line = text.slice(0, i).split("\n").length, column = i - text.lastIndexOf("\n", i - 1);
    throw new Error(`Not valid JSON at line ${line}, column ${column}`);
  };
  for (;;) {
    const ws0 = i;
    i = skip(i);
    if (i >= L) break;
    if (state === DONE) fail();
    const c = text.charCodeAt(i), d = stack.length, top = stack[d - 1];
    if (state === COLON) {
      if (c !== 58) fail();
      const j = skip(i + 1);
      emit(colon, ws0, j);
      i = j;
      state = VALUE;
      continue;
    }
    if (state === NEXT) {
      if (c === 44) {
        const j = skip(i + 1);
        if (top.parts) { top.members.push(top.parts.join("")); top.parts = []; } // the separator comes back when they are joined
        else emit(seps[d], ws0, j);
        i = j;
        state = top.obj ? KEY : VALUE;
        continue;
      }
      if (c !== (top.obj ? 125 : 93)) fail();
      stack.pop();
      if (top.parts) {
        top.members.push(top.parts.join(""));
        const { keys, members } = top;
        // Stable: a duplicated key keeps its members' order.
        const order = keys.map((_, n) => n).sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : a - b));
        sink = sinkOf();
        emit(order.map((m) => members[m]).join(seps[d]), i, i); // `from` = `to`: never matched as unchanged text
      }
      emit(closes[top.obj ? 0 : 1][d], ws0, i + 1);
      i++;
      state = d > 1 ? NEXT : DONE;
      continue;
    }
    if (state === KEY) {
      if (c !== 34) fail();
      const e = stringEnd(text, i);
      if (e < 0) fail();
      if (top.parts) {
        const raw = text.slice(i, e);
        top.keys.push(raw.includes("\\") ? (JSON.parse(raw) as string) : raw.slice(1, -1));
      }
      emit(null, i, e);
      i = e;
      state = COLON;
      continue;
    }
    // A value.
    if (c === 123 || c === 91) {
      const obj = c === 123, j = skip(i + 1);
      if (text.charCodeAt(j) === (obj ? 125 : 93)) { emit(obj ? "{}" : "[]", i, j + 1); i = j + 1; state = d ? NEXT : DONE; continue; }
      at(d + 1);
      emit(opens[obj ? 0 : 1][d + 1], i, j);
      i = j;
      const f: Frame = { obj, keys: [], members: [], parts: sort && obj ? [] : null };
      stack.push(f);
      if (f.parts) sink = f;
      state = obj ? KEY : VALUE;
      continue;
    }
    let e: number;
    if (c === 34) e = stringEnd(text, i);
    else {
      const re = c === 116 || c === 102 || c === 110 ? LIT : NUM;
      re.lastIndex = i;
      e = re.test(text) ? re.lastIndex : -1;
    }
    if (e < 0) fail();
    emit(null, i, e);
    i = e;
    state = d ? NEXT : DONE;
  }
  if (state !== DONE) fail();
  flushRun();
  toOut();
  return out.join("");
}

/** JSONL: each line on its own (one line each); invalid and blank lines are kept as they are, and the line endings too. */
export function reformatLines(text: string, style: Style): string {
  return text.split("\n").map((line) => {
    const cr = line.endsWith("\r"), body = cr ? line.slice(0, -1) : line;
    if (!body.trim()) return line;
    try {
      return reformat(body, { ...style, indent: null }) + (cr ? "\r" : "");
    } catch {
      return line;
    }
  }).join("\n");
}

/** The layout a file already has: its indent unit (null: on one line) and its line ending. */
export function styleOf(text: string): { indent: string | null; eol: string } {
  return { indent: multiLine(text) ? indentUnit(text) : null, eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

export type How = "format" | "minify" | "sort";

/**
 * The document's text reformatted. JSON: Format keeps the file's indent (`indent` for a file on one line), Minify puts
 * it on one line, Sort Keys keeps its layout; a final line break is kept. JSONL: Minify and Sort Keys work line by line;
 * Format makes one formatted JSON array of the lines (for a new tab), refused if a line is not valid JSON.
 */
export function reformatText(text: string, kind: JsonKind, how: How, indent: string): string {
  const own = styleOf(text), sort = how === "sort";
  if (kind === "jsonl" && how !== "format") return reformatLines(text, { indent: null, eol: own.eol, sort });
  const tail = /\n[ \t\r\n]*$/.test(text.slice(-64)) ? own.eol : "";
  if (kind === "jsonl") {
    const items: string[] = [];
    text.split("\n").forEach((line, n) => {
      if (!line.trim()) return;
      try {
        items.push(reformat(line, { indent: null, eol: "\n", sort: false }));
      } catch {
        throw new Error(`Line ${n + 1} is not valid JSON`);
      }
    });
    return reformat("[" + items.join(",") + "]", { indent, eol: own.eol, sort: false }) + tail;
  }
  try {
    return reformat(text, { indent: how === "minify" ? null : sort ? own.indent : own.indent ?? indent, eol: own.eol, sort }) + tail;
  } catch (err) {
    // Checked only after a failure, so valid JSON pays nothing for it.
    if (!(err instanceof RangeError) && blankJsonc(text) !== text) throw new Error("This file has comments or trailing commas, which Format, Minify and Sort Keys would remove.");
    throw err;
  }
}
