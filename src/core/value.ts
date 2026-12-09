import { parseText } from "./parse";
import { cellOf, cellText, cellType, columnsOf } from "./table";
import { typeOf } from "./tree";
import type { InvalidLine, PanelTable, Shown } from "./types";

/** Most chars the value panel receives; "Open" shows the rest. */
export const PANEL_MAX = 100_000;
/** Most chars an edit loads: editing needs the whole value, since saving a clipped one would cut it off. */
export const EDIT_MAX = 2_000_000;
/** Rows in the value panel's table; "Open as Table" shows all of them. */
export const PANEL_ROWS = 100;

// Columns come from the rows shown only, so a huge array costs no more than PANEL_ROWS elements.
function tableOf(arr: unknown[]): PanelTable {
  const head = arr.slice(0, PANEL_ROWS), columns = columnsOf(head);
  return {
    columns, total: arr.length,
    rows: head.map((el) => columns.map((c) => cellText(cellOf(el, c)))),
    types: head.map((el) => columns.map((c) => cellType(cellOf(el, c)))),
  };
}

/** Pretty JSON of `v` (as JSON.stringify(v, null, 2)), but stops soon after `max` chars: a huge subtree costs about `max`. */
export function prettyCapped(v: unknown, max: number): [text: string, truncated: boolean] {
  const parts: string[] = [];
  let len = 0;
  const put = (s: string) => { parts.push(s); len += s.length; };
  const walk = (x: unknown, ind: string): void => {
    const t = typeOf(x);
    if (t !== "object" && t !== "array") return put(JSON.stringify(x) ?? "null");
    const arr = t === "array", keys = arr ? [] : Object.keys(x as object), n = arr ? (x as unknown[]).length : keys.length;
    if (!n) return put(arr ? "[]" : "{}");
    const inner = ind + "  ";
    put(arr ? "[\n" : "{\n");
    for (let i = 0; i < n && len <= max; i++) {
      put(inner);
      if (!arr) put(JSON.stringify(keys[i]) + ": ");
      walk(arr ? (x as unknown[])[i] : (x as Record<string, unknown>)[keys[i]], inner);
      put(i < n - 1 ? ",\n" : "\n");
    }
    put(ind + (arr ? "]" : "}"));
  };
  walk(v, "");
  const text = parts.join("");
  return text.length > max ? [text.slice(0, max), true] : [text, false];
}

/** A JSON object/array held in a string (common in API responses), else undefined. */
function embeddedJson(s: string, max: number): unknown {
  if (s.length > max || !/^\s*[[{]/.test(s)) return undefined;
  try {
    const p = parseText(s);
    return p !== null && typeof p === "object" ? p : undefined;
  } catch {
    return undefined;
  }
}

/** `v` for the value panel: strings unescaped (pretty if they hold JSON), the rest as pretty JSON, cut at `max` chars. */
export function shownValue(v: unknown, max: number): Shown {
  const type = typeOf(v);
  if (type === "string" || type === "invalid") {
    const s = type === "string" ? (v as string) : (v as InvalidLine).raw, e = type === "string" ? embeddedJson(s, max) : undefined;
    if (e !== undefined) {
      const [text, truncated] = prettyCapped(e, max);
      return { type, text, length: s.length, count: null, truncated, embedded: true, table: null };
    }
    return { type, text: s.slice(0, max), length: s.length, count: null, truncated: s.length > max, embedded: false, table: null };
  }
  const [text, truncated] = prettyCapped(v, max);
  const count = type === "array" ? (v as unknown[]).length : type === "object" ? Object.keys(v as object).length : null;
  return { type, text, length: null, count, truncated, embedded: false, table: type === "array" ? tableOf(v as unknown[]) : null };
}
