import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useState } from "preact/hooks";
import { ariaSort, clampWidth, debounce, invalidLineError, nextSort } from "./query";
import { kind, requestTableWindow, reveal, table, tableCache, tableCount, tableFilters, tableSort } from "./state";
import { useViewport } from "./viewport";
import { keyAction, moveIndex, ROW_H } from "./virtual";

const HEAD = 2 * ROW_H; // sticky header row + filter row
const COL_W = 160;

function FilterInput({ col }: { col: string }) {
  const apply = useMemo(() => debounce((v: string) => { tableFilters.value = { ...tableFilters.peek(), [col]: v }; }, 250), [col]);
  useEffect(() => apply.cancel, [apply]);
  return (
    <input type="text" class="filter" placeholder="filter: text, =x, !=x, >n, <=n" aria-label={`Filter ${col}`}
      onInput={(e) => apply(e.currentTarget.value)} />
  );
}

/** The table of the array at `table.path`; App keys it by that path so filters reset per table. */
export function Table() {
  const t = table.value!, count = tableCount.value, cache = tableCache.value, sort = tableSort.value, filters = tableFilters.value;
  // A Map: column names come from the data and may be "constructor", "__proto__", ...
  const [widths, setWidths] = useState(() => new Map<string, number>());
  const sel = useSignal(0);
  const cur = Math.min(sel.value, Math.max(0, count - 1));
  const { ref, focusPending, onScroll, start, end, page } = useViewport(count, cur, HEAD);
  const width = (c: string) => widths.get(c) ?? COL_W;

  useEffect(() => requestTableWindow(start, end), [start, end, sort, filters]);

  const resizeStart = (col: string) => (e: PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement, x0 = e.clientX, w0 = width(col);
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => setWidths((w) => new Map(w).set(col, clampWidth(w0 + m.clientX - x0)));
    el.onpointerup = () => { el.onpointermove = null; el.onpointerup = null; };
  };
  const resizeKey = (col: string) => (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
    if (!d) return;
    e.preventDefault();
    setWidths((w) => new Map(w).set(col, clampWidth((w.get(col) ?? COL_W) + d)));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, button, [role=separator]")) return;
    const n = tableCount.peek(), s = Math.min(sel.peek(), n - 1), row = tableCache.peek().get(s);
    if (e.key === "Enter" && row) { e.preventDefault(); return reveal(table.peek()!.path.concat(row.source)); }
    const a = keyAction(e.key, undefined), i = a && moveIndex(a, s, page, n);
    if (i === null || i < 0) return;
    e.preventDefault();
    focusPending.current = true;
    sel.value = i;
  };

  const rows = [];
  for (let i = start; i < end; i++) {
    const r = cache.get(i), bad = r && kind.value === "jsonl" ? invalidLineError(t.columns, r.cells) : null;
    rows.push(
      <div key={i} role="row" data-index={i} class={`row trow${bad !== null ? " bad" : ""}`} aria-rowindex={i + 3}
        aria-selected={i === cur} tabIndex={i === cur ? 0 : -1} title={bad ?? undefined}
        // Read by VS Code's webview/context menu; each cell adds its column (VS Code merges the two).
        data-vscode-context={r && JSON.stringify({ webviewSection: "row", path: t.path.concat(r.source), hasKey: true, preventDefaultContextMenuItems: true })}
        onContextMenu={() => { sel.value = i; }}
        onClick={() => { sel.value = i; }} onDblClick={() => r && reveal(t.path.concat(r.source))}>
        {t.columns.map((c, k) => (
          <div key={c} role="gridcell" class="cell" style={{ width: `${width(c)}px` }} data-vscode-context={JSON.stringify({ col: c })}>
            {k === 0 && bad !== null && <span class="codicon codicon-error" aria-hidden="true" />}
            {r?.cells[k]}
          </div>
        ))}
      </div>,
    );
  }

  const total = t.columns.reduce((s, c) => s + width(c), 0);
  return (
    <div ref={ref} class="table" role="grid" aria-label="Table" aria-rowcount={count + 2} aria-colcount={t.columns.length}
      tabIndex={cur >= start && cur < end ? -1 : 0} onScroll={onScroll} onKeyDown={onKeyDown}>
      <div class="grid" style={{ width: `${total}px` }}>
        <div class="thead">
          <div role="row" class="hrow" aria-rowindex={1}>
            {t.columns.map((c) => {
              const dir = ariaSort(sort, c);
              return (
                <div key={c} role="columnheader" class="cell th" aria-sort={dir} style={{ width: `${width(c)}px` }}>
                  <button type="button" class="sort" title={`Sort by ${c}`} onClick={() => { tableSort.value = nextSort(tableSort.peek(), c); }}>
                    <span class="label">{c}</span>
                    {dir !== "none" && <span class={`codicon codicon-arrow-${dir === "ascending" ? "up" : "down"}`} aria-hidden="true" />}
                  </button>
                  <span class="resize" role="separator" aria-orientation="vertical" aria-label={`Resize ${c}`} tabIndex={0}
                    aria-valuenow={width(c)} aria-valuemin={40} aria-valuemax={2000}
                    onPointerDown={resizeStart(c)} onKeyDown={resizeKey(c)} />
                </div>
              );
            })}
          </div>
          <div role="row" class="hrow" aria-rowindex={2}>
            {t.columns.map((c) => (
              <div key={c} role="gridcell" class="cell" style={{ width: `${width(c)}px` }}><FilterInput col={c} /></div>
            ))}
          </div>
        </div>
        <div class="spacer" style={{ height: `${count * ROW_H}px` }}>
          <div class="window" style={{ transform: `translateY(${start * ROW_H}px)` }}>{rows}</div>
        </div>
      </div>
    </div>
  );
}
