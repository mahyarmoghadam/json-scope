import { useEffect, useRef, useState } from "preact/hooks";
import { formatJsonPath, pathsOf } from "../core/path";
import type { Row, Seg } from "../core/types";
import { goToTyped, pathPending, rowCache, segOf, selected, selectedPath, toWorker } from "./state";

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

const errorOf = (text: string): string | null => { const p = pathsOf(text); return Array.isArray(p) ? null : p.error; };

/**
 * The Tree view's one bar: the selected path as crumbs (ancestors go there; the current crumb or the bar's empty space
 * turns it into a box that takes a path like Ctrl+G), then the type and size, then the copy buttons.
 */
export function PathBar() {
  // Everything here follows `selected`; the path waits for the ancestor walk instead of showing an old row.
  const index = selected.value, crumbs = selectedPath.value, last = crumbs[crumbs.length - 1];
  const current = !pathPending.value && last?.index === index;
  const row = last?.index === index ? last.row : rowCache.value.get(index);
  const segs = crumbs.map((c) => segOf(c.row)).filter((s): s is Seg => s !== null);
  const pathText = !current ? "…" : row?.type === "invalid" ? `line ${row.key}` : formatJsonPath(segs);
  const [text, setText] = useState<string | null>(null); // null: showing the crumbs
  const input = useRef<HTMLInputElement>(null), here = useRef<HTMLButtonElement>(null), backToCrumb = useRef(false);

  useEffect(() => {
    if (text !== null && document.activeElement !== input.current) { input.current?.focus(); input.current?.select(); }
    if (text === null && backToCrumb.current) { backToCrumb.current = false; here.current?.focus(); }
  }, [text !== null]);

  const edit = () => setText(current ? formatJsonPath(segs) : "");
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); backToCrumb.current = true; setText(null); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (errorOf(text ?? "") !== null) return;
      // Focus the tree list itself first (this blur closes the box), not its current row: a far jump scrolls that row
      // out and drops it, which would leave focus nowhere. Focus on the list follows the new selection once rendered.
      document.querySelector<HTMLElement>(".tree")?.focus();
      setText(null);
      goToTyped(text ?? "");
    }
  };
  const err = text === null ? null : errorOf(text);
  const parts = crumbs.filter((c) => c.row.key !== null);

  return (
    <div class="pathbar">
      {text !== null ? (
        <div class="path-edit">
          <input ref={input} type="text" spellcheck={false} autocomplete="off" aria-label="Go to path" value={text}
            placeholder="$.orders[3].customer, orders.3.customer or /orders/3/customer"
            aria-invalid={err !== null} aria-describedby={err !== null ? "path-error" : undefined}
            onInput={(e) => setText(e.currentTarget.value)} onKeyDown={onKeyDown} onBlur={() => setText(null)} />
          {err !== null && <div id="path-error" class="query-error" role="alert">{err}</div>}
        </div>
      ) : (
        <nav class="crumbs" aria-label="Path" onClick={(e) => { if (e.target === e.currentTarget) edit(); }}>
          <span>$</span>
          {pathPending.value && (crumbs[0]?.row.depth ?? 1) > 0 && (
            <span class="crumb"><span class="codicon codicon-chevron-right" aria-hidden="true" /><span aria-label="ancestors loading">…</span></span>
          )}
          {parts.map((c, k) => {
            const seg = segs[k], label = c.row.type === "invalid" ? `line ${c.row.key}` : typeof seg === "number" ? `[${seg}]` : seg;
            const isLast = k === parts.length - 1;
            return (
              <span key={c.index} class="crumb">
                <span class="codicon codicon-chevron-right" aria-hidden="true" />
                {isLast
                  ? <button ref={here} type="button" aria-current="location" aria-label={`Edit path ${pathText}`} title={`${pathText}\nClick or press Enter to type a path`} onClick={edit}>{label}</button>
                  : <button type="button" onClick={() => toWorker({ t: "reveal", path: segs.slice(0, k + 1) })}>{label}</button>}
              </span>
            );
          })}
          {!parts.length && (
            <button ref={here} type="button" class="edit-root" aria-label="Edit path" title="Edit the path (Enter)" onClick={edit}>
              <span class="codicon codicon-edit" aria-hidden="true" />
            </button>
          )}
        </nav>
      )}
      {row && <span class="meta">{[row.type, lengthOf(row)].filter(Boolean).join(" · ")}</span>}
      <span class="actions">
        {BUTTONS.map((b) => (
          <button key={b.what} type="button" class="icon" aria-label={b.label} title={b.label} disabled={b.what === "key" && row?.key === null}
            onClick={() => toWorker({ t: "copy", index: selected.peek(), what: b.what })}>
            <span class={`codicon codicon-${b.icon}`} aria-hidden="true" />
          </button>
        ))}
      </span>
    </div>
  );
}
