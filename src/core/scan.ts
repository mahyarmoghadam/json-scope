import type { JsonKind, Seg } from "./types";

/**
 * A fast, read-only scanner of JSON text: finds a node by path without building anything, skipping every value that is
 * not on the path (strings by indexOf, containers by bracket depth). Replaces a full jsonc-parser visit, which took
 * ~1.3 s to reach the end of a 100 MB file. Malformed text gives null, never a throw.
 */

/** A member's text [start, end): key (objects) to the end of its value, no comma. Key offsets are -1 for array items. */
export interface Member { start: number; end: number; keyStart: number; keyEnd: number; valueStart: number }
/** A value's text. */
export interface Span { offset: number; length: number }
export interface Located extends Span {
  /** The node as a member of its container, its position there, and its neighbours. JSONL lines: the line with its break. */
  member: Member; index: number;
  prev: Member | null; next: Member | null;
  /** The container's '{' / '[' and '}' / ']' (JSONL lines: -1 and the text's length). */
  open: number; close: number;
  /** Its key appears more than once in that object (JSON.parse keeps the last; so does locate). */
  duplicate: boolean;
  /** The keys of that object (null for an array or JSONL lines). */
  keys: Set<string> | null;
}
export interface Container { open: number; close: number; count: number; last: Member | null; keys: Set<string> | null }

const isWs = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;

/**
 * JSONC: at `/`, the offset after a `//` comment (at its line break, not included) or a `/* *\/` comment (`t.length`
 * if unterminated); `i` itself if no comment starts there.
 */
export function skipComment(t: string, i: number): number {
  const n = t.charCodeAt(i + 1);
  if (t.charCodeAt(i) !== 47 || (n !== 47 && n !== 42)) return i;
  const end = n === 47 ? t.indexOf("\n", i) : t.indexOf("*/", i + 2);
  return end < 0 ? t.length : n === 47 ? (t.charCodeAt(end - 1) === 13 ? end - 1 : end) : end + 2; // CRLF: the \r is the line break's
}

/** Past whitespace and comments. */
function ws(t: string, i: number): number {
  for (;;) {
    while (i < t.length && isWs(t.charCodeAt(i))) i++;
    if (t.charCodeAt(i) !== 47) return i;
    const e = skipComment(t, i);
    if (e === i) return i;
    i = e;
  }
}

/** `t[i]` is '"': the offset after the closing quote (t.length if there is none). */
function skipString(t: string, i: number): number {
  for (let j = i + 1; ;) {
    const q = t.indexOf('"', j);
    if (q < 0) return t.length;
    let b = q - 1;
    while (t.charCodeAt(b) === 92) b--;
    if ((q - 1 - b) % 2 === 0) return q + 1; // an even number of backslashes: not escaped
    j = q + 1;
  }
}

/** `i` is where a value starts: the offset after it. */
function skipValue(t: string, i: number): number {
  const c = t.charCodeAt(i);
  if (c === 34) return skipString(t, i);
  if (c === 123 || c === 91) {
    let depth = 0;
    for (let j = i; j < t.length; j++) {
      const d = t.charCodeAt(j);
      if (d === 34) j = skipString(t, j) - 1;
      else if (d === 47) j = Math.max(j, skipComment(t, j) - 1); // a bracket or quote in a comment is not code
      else if (d === 123 || d === 91) depth++;
      else if (d === 125 || d === 93) { if (--depth === 0) return j + 1; }
    }
    return t.length;
  }
  let j = i;
  for (; j < t.length; j++) { const d = t.charCodeAt(j); if (d === 44 || d === 125 || d === 93 || d === 47 || isWs(d)) break; }
  return j;
}

function keyAt(t: string, start: number, end: number): string | null {
  const raw = t.slice(start + 1, end - 1);
  if (!raw.includes("\\")) return raw;
  try { return JSON.parse(t.slice(start, end)) as string; } catch { return null; }
}

/**
 * Calls `visit` for each member of the container at `open`, in order; `visit` returns true to stop.
 * `descend`, if given, may take over a member's value: it returns the value's end (it scanned it), -1 to stop, or
 * undefined to have it skipped as usual.
 * Returns the offset of the closing bracket, -1 if stopped, -2 if the text is malformed.
 */
function eachMember(
  t: string, open: number, visit: (m: Member, key: string | null, i: number) => boolean,
  descend?: (key: string | null, i: number, valueStart: number) => number | undefined,
): number {
  const obj = t.charCodeAt(open) === 123, close = obj ? 125 : 93;
  let j = ws(t, open + 1);
  if (t.charCodeAt(j) === close) return j;
  for (let i = 0; ; i++) {
    const start = j;
    let keyStart = -1, keyEnd = -1, key: string | null = null;
    if (obj) {
      if (t.charCodeAt(j) !== 34) return -2;
      keyStart = j; keyEnd = skipString(t, j);
      key = keyAt(t, keyStart, keyEnd);
      j = ws(t, keyEnd);
      if (t.charCodeAt(j) !== 58) return -2;
      j = ws(t, j + 1);
    }
    if (j >= t.length) return -2;
    const valueStart = j, d = descend?.(key, i, j);
    if (d === -1) return -1;
    const end = d ?? skipValue(t, j);
    if (visit({ start, end, keyStart, keyEnd, valueStart }, key, i)) return -1;
    j = ws(t, end);
    const c = t.charCodeAt(j);
    if (c === close) return j;
    if (c !== 44) return -2;
    j = ws(t, j + 1);
    if (t.charCodeAt(j) === close) return j; // a trailing comma (JSONC)
  }
}

/** Finds `seg` among the members of the container at `open`: the member (last one for a repeated key) and its neighbours. */
function find(t: string, open: number, seg: Seg, needEnd: boolean): Omit<Located, "offset" | "length"> | null {
  const obj = t.charCodeAt(open) === 123;
  if (obj !== (typeof seg === "string")) return null;
  let hit: Member | null = null, index = -1, prev: Member | null = null, next: Member | null = null, count = 0;
  let last: Member | null = null, wantNext = false;
  const keys = obj ? new Set<string>() : null;
  const close = eachMember(t, open, (m, key, i) => {
    if (keys && key !== null) keys.add(key);
    if (wantNext) { next = m; wantNext = false; if (!obj && !needEnd) return true; }
    if (obj ? key === seg : i === seg) { hit = m; index = i; prev = last; next = null; wantNext = true; count++; }
    last = m;
    return false;
  });
  if (close === -2 || !hit) return null;
  return { member: hit, index, prev, next, open, close: close >= 0 ? close : -1, duplicate: count > 1, keys };
}

/** Where the value at `path` is (path.length ≥ 1; for JSONL, path[0] is the line); null if nothing is there. */
export function locate(text: string, kind: JsonKind, path: Seg[]): Located | null {
  if (!path.length) return null;
  if (kind === "jsonl") {
    if (typeof path[0] !== "number") return null;
    const line = lineMember(text, path[0]);
    if (!line || path.length === 1) return line;
    // Inside a line: scan a copy of the line (an invalid line must not let the scan run into the next ones).
    const sub = text.slice(line.offset, line.offset + line.length), r = locateIn(sub, path.slice(1));
    return r && shift(r, line.offset);
  }
  return locateIn(text, path);
}

function locateIn(t: string, path: Seg[]): Located | null {
  return level(t, ws(t, 0), path, 0, false).r;
}

/**
 * Finds path[k..] in the value at `v`, in one pass: the matching member's value is descended into, not skipped first.
 * `needEnd`: an enclosing object still has to look at its later members (a repeated key wins), so this value is
 * scanned to its end, and `end` is the offset after it; otherwise an array stops as soon as it has what it needs.
 */
function level(t: string, v: number, path: Seg[], k: number, needEnd: boolean): { r: Located | null; end: number } {
  const seg = path[k], c = t.charCodeAt(v), obj = c === 123;
  const miss = () => ({ r: null, end: needEnd ? skipValue(t, v) : -1 });
  if ((c !== 123 && c !== 91) || obj !== (typeof seg === "string")) return miss();
  if (k === path.length - 1) {
    const f = find(t, v, seg, needEnd);
    if (!f) return miss();
    const m = f.member;
    return { r: { ...f, offset: m.valueStart, length: m.end - m.valueStart }, end: f.close >= 0 ? f.close + 1 : -1 };
  }
  let r: Located | null = null;
  // Objects go on after a match (a later repeat of the key wins, as in JSON.parse), so they need their values' ends.
  const close = eachMember(t, v, () => false, (key, i, valueStart) => {
    if (obj ? key !== seg : i !== seg) return undefined;
    const sub = level(t, valueStart, path, k + 1, obj || needEnd);
    r = sub.r;
    return obj || needEnd ? sub.end : -1;
  });
  if (close === -2) return { r: null, end: -1 };
  return { r, end: close >= 0 ? close + 1 : -1 };
}

function shift(r: Located, by: number): Located {
  const s = (m: Member | null) => m && { start: m.start + by, end: m.end + by, keyStart: m.keyStart < 0 ? -1 : m.keyStart + by, keyEnd: m.keyEnd < 0 ? -1 : m.keyEnd + by, valueStart: m.valueStart + by };
  return { ...r, offset: r.offset + by, member: s(r.member)!, prev: s(r.prev), next: s(r.next), open: r.open + by, close: r.close + by };
}

/** The container at `path` ([] = root; JSONL root: the lines); null if there is none. */
export function container(text: string, kind: JsonKind, path: Seg[]): Container | null {
  if (kind === "jsonl" && !path.length) {
    let count = 0, last: Member | null = null;
    eachLine(text, (m) => { count++; last = m; return false; });
    return { open: -1, close: text.length, count, last, keys: null };
  }
  let open: number;
  if (path.length) {
    const l = locate(text, kind, path);
    if (!l) return null;
    open = l.offset;
  } else open = ws(text, 0);
  const c = text.charCodeAt(open);
  if (c !== 123 && c !== 91) return null;
  const keys = c === 123 ? new Set<string>() : null;
  let count = 0, last: Member | null = null;
  const close = eachMember(text, open, (m, key) => { count++; last = m; if (keys && key !== null) keys.add(key); return false; });
  return close < 0 ? null : { open, close, count, last, keys };
}

/** Calls `visit` for each non-blank line (member: the line with its line break; valueStart: where the line starts). */
function eachLine(t: string, visit: (m: Member, raw: Span, i: number) => boolean): void {
  for (let pos = 0, i = 0; pos < t.length;) {
    const nl = t.indexOf("\n", pos), stop = nl < 0 ? t.length : nl;
    const rawEnd = stop > pos && t.charCodeAt(stop - 1) === 13 ? stop - 1 : stop;
    if (t.slice(pos, rawEnd).trim() !== "") {
      if (visit({ start: pos, end: nl < 0 ? t.length : nl + 1, keyStart: -1, keyEnd: -1, valueStart: pos }, { offset: pos, length: rawEnd - pos }, i++)) return;
    }
    pos = stop + 1;
  }
}

function lineMember(t: string, n: number): Located | null {
  let hit: Located | null = null, prev: Member | null = null;
  eachLine(t, (m, raw, i) => {
    if (hit) { hit.next = m; return true; }
    if (i === n) hit = { ...raw, member: m, index: i, prev, next: null, open: -1, close: t.length, duplicate: false, keys: null };
    prev = m;
    return false;
  });
  return hit;
}

/** The n-th non-blank line, without its line break: JSONL rows count those only (see parseDocument). */
export function nthLine(text: string, n: number): Span | null {
  const l = lineMember(text, n);
  return l && { offset: l.offset, length: l.length };
}

/** The root value's text (JSON); null for an empty text. */
export function rootSpan(text: string): Span | null {
  const s = ws(text, 0);
  return s < text.length ? { offset: s, length: skipValue(text, s) - s } : null;
}
