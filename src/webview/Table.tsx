import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { colLabel } from "../core/table";
import { ariaSort, clampWidth, debounce, invalidLineError, isSaveKey, nextSort } from "./query";
import { kind, nodeContext, panelEdit, requestOp, requestTableWindow, reveal, saveEdit, startCellEdit, table, tableCache, tableCol, tableCount, tableFilters, tableSel as sel, tableSort, version, type PanelEdit } from "./state";
import { useViewport } from "./viewport";
import { keyAction, moveIndex, ROW_H } from "./virtual";

const HEAD = 2 * ROW_H; // sticky header row + filter row
const COL_W = 160;

function FilterInput({ col }: { col: string }) {
  const apply = useMemo(() => debounce((v: string) => { tableFilters.value = { ...tableFilters.peek(), [col]: v }; }, 250), [col]);
  useEffect(() => apply.cancel, [apply]);
  return (
    <input type="text" class="filter" placeholder="Filter…" aria-label={`Filter ${colLabel(col)}`}
      title="Contains text, or =x, !=x, >n, >=n, <n, <=n"
      onInput={(e) => apply(e.currentTarget.value)} />
  );
}

/** In-cell editor (main table and value panel table): Enter applies, Ctrl+S applies and saves the file, Escape cancels; focus returns to the table. */
export function CellEditor({ e }: { e: PanelEdit }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); if (e.error === null) ref.current?.select(); }, [e.error]);
  const done = (k: KeyboardEvent, save: boolean, thenSave = false) => {
    k.preventDefault();
    k.stopPropagation();
    (ref.current?.closest(".trow, .value-table") as HTMLElement | null)?.focus();
    if (save) saveEdit(thenSave); else panelEdit.value = null;
  };
  return (
    <input ref={ref} type="text" class="cell-edit" spellcheck={false} value={e.text} readOnly={e.saving}
      aria-label={e.mode === "string" ? "Edit text" : "Edit JSON"} aria-invalid={e.error !== null} title={e.error ?? undefined}
      onInput={(x) => { panelEdit.value = { ...e, text: x.currentTarget.value, error: null }; }}
      onKeyDown={(k) => {
        if (k.key === "Enter") done(k, true);
        else if (k.key === "Escape") done(k, false);
        else if (isSaveKey(k)) done(k, true, true);
      }}
      onDblClick={(x) => x.stopPropagation()} />
  );
}

/** The table of the array at `table.path`; App keys it by that path so filters reset per table. */
export function Table() {
  const t = table.value!, count = tableCount.value, cache = tableCache.value, sort = tableSort.value, filters = tableFilters.value;
  // A Map: column names come from the data and may be "constructor", "__proto__", ...
  const [widths, setWidths] = useState(() => new Map<string, number>());
  const cur = Math.min(sel.value, Math.max(0, count - 1)), col = tableCol.value, editing = panelEdit.value?.cell?.in === "table" ? panelEdit.value : null;
  const { ref, focusPending, onScroll, start, end, page } = useViewport(count, cur, HEAD);
  const width = (c: string) => widths.get(c) ?? COL_W;

  // `version`: an edit changed the data.
  useEffect(() => requestTableWindow(start, end), [start, end, sort, filters, version.value]);
  // Sorting or filtering moves rows: an in-cell edit would sit on another row (it still saves to its own path).
  useEffect(() => { if (panelEdit.peek()?.cell?.in === "table") panelEdit.value = null; }, [sort, filters]);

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
    if (e.key === "F2" && row) { e.preventDefault(); return startCellEdit(s, tableCol.peek() ?? table.peek()!.columns[0]); }
    const tp = table.peek()!.path, cols = table.peek()!.columns;
    if (e.key === "Delete" && row) { e.preventDefault(); return requestOp("deleteRow", { path: tp.concat(row.source), type: "object", key: row.source }); }
    if (e.key === "Insert") { e.preventDefault(); return requestOp("addRow", { path: tp, type: "array", key: tp[tp.length - 1] ?? null, cols }); }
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
      <div key={i} role="row" data-index={i} class={`row trow${i % 2 ? " odd" : ""}${bad !== null ? " bad" : ""}`} aria-rowindex={i + 3}
        aria-selected={i === cur} tabIndex={i === cur ? 0 : -1} title={bad ?? undefined}
        // Read by VS Code's webview/context menu; each cell adds its column (VS Code merges the two).
        data-vscode-context={r && JSON.stringify({ webviewSection: "row", hasKey: true, ...nodeContext(t.path.concat(r.source), r.types.length ? "object" : "null"), tableRow: true, cols: t.columns, preventDefaultContextMenuItems: true })}
        onContextMenu={() => { sel.value = i; }}
        onClick={() => { sel.value = i; }}>
        {t.columns.map((c, k) => (
          <div key={c} role="gridcell" class={`cell t-${r?.types[k] || "none"}${i === cur && c === col ? " cur" : ""}`} style={{ width: `${width(c)}px` }} title={r?.cells[k] || undefined} data-vscode-context={JSON.stringify({ col: c })}
            onClick={() => { tableCol.value = c; }}
            // An invalid JSONL line has no fields: the whole line is edited, in the value panel.
            onDblClick={() => r && startCellEdit(i, bad !== null ? null : c)}>
            {k === 0 && bad !== null && <span class="codicon codicon-error" aria-hidden="true" />}
            {editing?.cell?.row === i && editing.cell.col === c ? <CellEditor e={editing} /> : r?.cells[k]}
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
                  <button type="button" class="sort" title={`Sort by ${colLabel(c)}`} onClick={() => { tableSort.value = nextSort(tableSort.peek(), c); }}>
                    <span class="label">{colLabel(c)}</span>
                    {dir !== "none" && <span class={`codicon codicon-arrow-${dir === "ascending" ? "up" : "down"}`} aria-hidden="true" />}
                  </button>
                  <span class="resize" role="separator" aria-orientation="vertical" aria-label={`Resize ${colLabel(c)}`} tabIndex={0}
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
