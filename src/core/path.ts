import type { Seg } from "./types";

const IDENT = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

export function formatJsonPath(path: Seg[]): string {
  return path.reduce<string>((acc, s) => {
    if (typeof s === "number") return `${acc}[${s}]`;
    if (IDENT.test(s)) return `${acc}.${s}`;
    return `${acc}['${s.replace(/[\\']/g, "\\$&")}']`;
  }, "$");
}

export function formatJsPath(path: Seg[], root = "data"): string {
  return path.reduce<string>((acc, s) => {
    if (typeof s === "number") return `${acc}[${s}]`;
    if (IDENT.test(s)) return `${acc}.${s}`;
    return `${acc}[${JSON.stringify(s)}]`;
  }, root);
}

const WILDCARD = { error: "Use JSONPath search for wildcards and filters" };

/**
 * A typed path: `$.a[3]['b c']`, `data.a[3]["b c"]` (as Copy Path / Copy JS Path write them), `a[3].b`, `a.3.b`, or a
 * JSON Pointer `/a/3/b`. Dotted and pointer segments stay strings ("3"); resolvePath reads them as indexes on arrays.
 */
export function parsePath(text: string): Seg[] | { error: string } {
  const t = text.trim();
  if (t.startsWith("/")) return t.slice(1).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
  const out: Seg[] = [];
  const bad = (i: number) => ({ error: i < t.length ? `Not a path: unexpected "${t[i]}" at ${i + 1}` : "Not a path: it ends too early" });
  // A dotted name: up to the next ".", "[" or the end; nothing else that a name in a path cannot hold.
  const name = (i: number): number => { let j = i; while (j < t.length && !".[] \t'\"".includes(t[j])) j++; return j; };
  let i = t[0] === "$" ? 1 : /^data(?=[.[]|$)/.test(t) ? 4 : 0;
  if (i === 0 && t && t[0] !== "[") { const j = name(0); if (j === 0) return bad(0); out.push(t.slice(0, j)); i = j; }
  while (i < t.length) {
    if (t[i] === ".") {
      if (t[i + 1] === "." || t[i + 1] === "*") return WILDCARD;
      const j = name(i + 1);
      if (j === i + 1) return bad(j);
      out.push(t.slice(i + 1, j));
      i = j;
    } else if (t[i] === "[") {
      let j = i + 1;
      while (t[j] === " ") j++;
      const c = t[j];
      if (c === "*" || c === "?" || c === "(") return WILDCARD;
      if (c === "'" || c === '"') {
        // 'a\'b' as Copy Path writes it (a backslash takes the next character); "a\"b" is a JSON string.
        let k = j + 1, s = "";
        while (k < t.length && t[k] !== c) { if (t[k] === "\\") k++; s += t[k++] ?? ""; }
        if (k >= t.length) return bad(k);
        if (c === '"') { try { s = JSON.parse(t.slice(j, k + 1)); } catch { return bad(j); } }
        out.push(s);
        j = k + 1;
      } else {
        const m = /^\d+/.exec(t.slice(j));
        if (!m) return bad(j);
        out.push(Number(m[0]));
        j += m[0].length;
      }
      while (t[j] === " ") j++;
      if (t[j] !== "]") return bad(j);
      i = j + 1;
    } else return bad(i);
  }
  return out;
}

/**
 * The readings of a typed path to try, in order. `data.x` is Copy JS Path's root `data` (the root's x), or else a
 * top-level "data" key (API responses are often wrapped in one): both, root first.
 */
export function pathsOf(text: string): Seg[][] | { error: string } {
  const p = parsePath(text);
  if (!Array.isArray(p)) return p;
  if (!/^data(?=[.[]|$)/.test(text.trim())) return [p];
  // "data" alone: going to the root is no jump; a "data" key first.
  return p.length ? [p, ["data", ...p]] : [["data"], []];
}

/** The first reading found whole; if none is, the one that gets furthest (the first of equals). */
export function goTo(root: unknown, paths: Seg[][], invalid?: (v: object) => boolean): { path: Seg[]; missing?: string } {
  let best: { path: Seg[]; missing?: string } | null = null;
  for (const p of paths) {
    const r = resolvePath(root, p, invalid);
    if (!r.missing) return r;
    if (!best || r.path.length > best.path.length) best = r;
  }
  return best ?? { path: [] };
}

const what = (v: unknown) =>
  v === null ? "null" : typeof v === "object" ? "a number" /* a big number (JSON.rawJSON) */ : typeof v === "number" ? "a number" : `a ${typeof v}`;

/**
 * `path` in `root`: the deepest part of it that exists, with array indexes as numbers and object keys as strings, and
 * when it stops early, what is missing (for a note).
 */
export function resolvePath(root: unknown, path: Seg[], invalid?: (v: object) => boolean): { path: Seg[]; missing?: string } {
  let v = root;
  const out: Seg[] = [];
  for (const s of path) {
    const here = formatJsonPath(out);
    if (Array.isArray(v)) {
      const k = typeof s === "number" ? s : /^(0|[1-9]\d*)$/.test(s) ? Number(s) : -1;
      if (k < 0) return { path: out, missing: `${here} is an array: no ${JSON.stringify(s)}` };
      if (k >= v.length) return { path: out, missing: `${here} has ${v.length} item${v.length === 1 ? "" : "s"}: no [${k}]` };
      out.push(k);
      v = v[k];
    } else if (v !== null && typeof v === "object" && !JSON.isRawJSON(v) && !invalid?.(v)) {
      const k = String(s);
      if (!Object.hasOwn(v, k)) return { path: out, missing: `No ${JSON.stringify(k)} in ${here}` };
      out.push(k);
      v = (v as Record<string, unknown>)[k];
    } else {
      const kind = v !== null && typeof v === "object" && invalid?.(v) ? "an invalid line" : what(v);
      return { path: out, missing: `${here} is ${kind}: no ${typeof s === "number" ? `[${s}]` : JSON.stringify(s)}` };
    }
  }
  return { path: out };
}
