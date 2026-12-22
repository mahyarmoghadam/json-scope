import type { Seg } from "./types";

/** Where someone was in a file: what was expanded, the selected node and the view (Table: on which list). */
export interface Place { open: Seg[][]; sel: Seg[] | null; view: "tree" | "table"; table?: Seg[]; flat?: true }

/** At most this many expanded containers are kept (a deep-expanded huge tree keeps its first ones). */
export const MAX_OPEN = 1000;
const MAX_FILES = 50;

export const isPath = (p: unknown): p is Seg[] =>
  Array.isArray(p) && p.every((s) => typeof s === "string" || (Number.isInteger(s) && s >= 0));

export function isPlace(p: unknown): p is Place {
  if (typeof p !== "object" || p === null) return false;
  const { open, sel, view, table, flat } = p as Record<string, unknown>;
  return Array.isArray(open) && open.length <= MAX_OPEN && open.every(isPath) && (sel === null || isPath(sel)) &&
    (view === "tree" || view === "table") && (table === undefined || isPath(table)) && (flat === undefined || flat === true);
}

/** The list with `uri`'s place as the most recent (last), keeping the `max` most recent files. */
export function remember(list: [string, Place][], uri: string, place: Place, max = MAX_FILES): [string, Place][] {
  return [...list.filter(([u]) => u !== uri), [uri, place] as [string, Place]].slice(-max);
}
