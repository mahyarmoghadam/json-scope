import { JSONPath } from "jsonpath-plus";
import { formatJsonPath } from "./path";
import { preview, typeOf } from "./tree";
import type { HitList, Seg } from "./types";

interface Result { value: unknown; parent: unknown; parentProperty: string | number | null }

// jsonpath-plus path/pointer strings drop or mangle some keys, so resolve paths by container identity.
const cache = new WeakMap<object, Map<object, Seg[]>>();
function containerPaths(root: unknown): Map<object, Seg[]> {
  const isObj = typeof root === "object" && root !== null;
  const hit = isObj ? cache.get(root) : undefined;
  if (hit) return hit;
  const m = new Map<object, Seg[]>();
  if (isObj) {
    const stack: [object, Seg[]][] = [[root, []]];
    while (stack.length) {
      const [o, p] = stack.pop()!;
      m.set(o, p);
      if (Array.isArray(o)) o.forEach((c, i) => { if (typeof c === "object" && c !== null) stack.push([c, [...p, i]]); });
      else for (const k of Object.keys(o)) { const c = (o as Record<string, unknown>)[k]; if (typeof c === "object" && c !== null) stack.push([c, [...p, k]]); }
    }
    cache.set(root, m);
  }
  return m;
}

export function runJsonPath(root: unknown, expr: string, limit = 1000): HitList {
  let res: Result[] | undefined;
  try {
    if (!root) JSONPath({ path: expr, json: { a: [1] }, eval: "safe" }); // validate: falsy roots skip evaluation
    res = JSONPath({ path: expr, json: root as object, resultType: "all", eval: "safe", wrap: true }) as unknown as Result[] | undefined;
  } catch (e) {
    throw new Error(`Invalid JSONPath: ${(e as Error).message}`);
  }
  if (!res) return { items: [], total: 0, capped: false }; // jsonpath-plus returns undefined for falsy roots
  // A big int is a RawJSON object; its internal `rawJSON` string is not part of the document.
  res = res.filter(r => !(typeof r.parent === "object" && r.parent !== null && JSON.isRawJSON(r.parent)));
  const paths = containerPaths(root);
  const items = res.slice(0, limit).map(r => {
    const base = typeof r.parent === "object" && r.parent !== null ? paths.get(r.parent) : undefined;
    const path: Seg[] = base ? [...base, Array.isArray(r.parent) ? Number(r.parentProperty) : String(r.parentProperty)] : [];
    return { path, pathText: formatJsonPath(path), key: path.length ? path[path.length - 1] : null, snippet: preview(r.value), type: typeOf(r.value) };
  });
  return { items, total: res.length, capped: res.length > limit };
}
