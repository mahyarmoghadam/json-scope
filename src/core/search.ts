import { invalidLines } from "./parse";
import { formatJsonPath } from "./path";
import { preview } from "./tree";
import type { Hit, HitList, InvalidLine, Seg } from "./types";

export function search(root: unknown, query: string, opts: { regex?: boolean; limit?: number }): HitList {
  const limit = opts.limit ?? 1000;
  const out: HitList = { items: [], total: 0, capped: false };
  if (!query) return out;
  let test: (s: string) => boolean;
  if (opts.regex) {
    const re = new RegExp(query, "i"); // a bad pattern throws "Invalid regular expression: …"
    test = s => re.test(s);
  } else {
    const q = query.toLowerCase();
    test = s => s.toLowerCase().includes(q);
  }
  const stack: { v: unknown; path: Seg[] }[] = [{ v: root, path: [] }];
  while (stack.length) {
    const { v, path } = stack.pop()!;
    const key = path.length ? path[path.length - 1] : null;
    const obj = typeof v === "object" && v !== null;
    // Big ints and invalid JSONL lines are leaves matched by their source text.
    const leafText = obj && JSON.isRawJSON(v) ? (v as { rawJSON: string }).rawJSON
      : obj && invalidLines.has(v) ? (v as InvalidLine).raw
      : obj ? null : String(v);
    if ((typeof key === "string" && test(key)) || (leafText !== null && test(leafText))) {
      out.total++;
      if (out.items.length < limit) out.items.push({ path, pathText: formatJsonPath(path), key, snippet: preview(v) } as Hit);
    }
    if (leafText !== null) continue;
    const o = v as Record<string, unknown>;
    // push in reverse so pop yields document order
    if (Array.isArray(v)) for (let i = v.length - 1; i >= 0; i--) stack.push({ v: v[i], path: [...path, i] });
    else { const ks = Object.keys(o); for (let i = ks.length - 1; i >= 0; i--) stack.push({ v: o[ks[i]], path: [...path, ks[i]] }); }
  }
  out.capped = out.total > out.items.length;
  return out;
}
