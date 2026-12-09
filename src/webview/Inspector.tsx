import { formatJsonPath } from "../core/path";
import type { Row, Seg } from "../core/types";
import { pathPending, rowCache, segOf, selected, selectedPath, toWorker } from "./state";

function lengthOf(row: Row): string | null {
  const n = row.childCount;
  if (row.type === "array") return `${n} ${n === 1 ? "item" : "items"}`;
  if (row.type === "object") return `${n} ${n === 1 ? "key" : "keys"}`;
  // Long strings arrive clipped with a trailing "…"; their length is unknown here.
  if (row.type === "string" && row.preview.endsWith('"')) return `${(JSON.parse(row.preview) as string).length} chars`;
  return null;
}

const BUTTONS = [
  { what: "path", label: "Copy path", icon: "copy" },
  { what: "jspath", label: "Copy JS path", icon: "symbol-namespace" },
  { what: "value", label: "Copy value", icon: "json" },
  { what: "key", label: "Copy key", icon: "symbol-key" },
] as const;

export function Inspector() {
  // Everything here follows `selected`; the path text waits for the ancestor walk instead of showing an old row.
  const index = selected.value, crumbs = selectedPath.value, last = crumbs[crumbs.length - 1];
  const row = last?.index === index ? last.row : rowCache.value.get(index);
  const pathText = pathPending.value || last?.index !== index ? "…"
    : row?.type === "invalid" ? `line ${row.key}`
    : formatJsonPath(crumbs.map((c) => segOf(c.row)).filter((s): s is Seg => s !== null));
  return (
    <footer class="inspector">
      <span class="path" title={pathText}>{pathText}</span>
      {row && <span class="meta">{[row.type, lengthOf(row)].filter(Boolean).join(" · ")}</span>}
      <span class="actions">
        {BUTTONS.map((b) => (
          <button key={b.what} type="button" aria-label={b.label} title={b.label} disabled={b.what === "key" && row?.key === null}
            onClick={() => toWorker({ t: "copy", index: selected.peek(), what: b.what })}>
            <span class={`codicon codicon-${b.icon}`} aria-hidden="true" /> <span class="btn-label">{b.label}</span>
          </button>
        ))}
      </span>
    </footer>
  );
}
