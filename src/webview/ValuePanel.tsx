import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatJsonPath } from "../core/path";
import type { PanelTable, Seg } from "../core/types";
import { jsonTokens, panelMeta } from "./query";
import { CellEditor } from "./Table";
import { panelEdit, panelMode, panelOpen, panelValue, requestValue, reveal, saveEdit, startEdit, toWorker, valueTarget, version, type PanelEdit } from "./state";

const MIN_H = 60;
const clampHeight = (h: number) => Math.round(Math.max(MIN_H, Math.min(window.innerHeight - 120, h)));

function JsonText({ text }: { text: string }) {
  const tokens = useMemo(() => jsonTokens(text), [text]);
  return (
    <pre class="value-text" tabIndex={0} aria-label="Value as JSON">
      {tokens.map((t, i) => (t.cls ? <span key={i} class={t.cls}>{t.text}</span> : t.text))}
    </pre>
  );
}

/**
 * The first rows of an array. Click or arrow keys select a cell; double-click, F2 or Enter edits it (as in the main table).
 * Double-click a row number to show that element in the tree.
 */
function MiniTable({ t, path, editing }: { t: PanelTable; path: Seg[]; editing: PanelEdit | null }) {
  const [at, setAt] = useState<[row: number, col: number] | null>(null);
  const edit = (i: number, k: number) => {
    setAt([i, k]);
    startEdit({ path: path.concat(i), col: t.columns[k] }, { row: i, col: t.columns[k], in: "panel" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input")) return;
    const [i, k] = at ?? [0, 0];
    const move: Record<string, [number, number]> = { ArrowUp: [i - 1, k], ArrowDown: [i + 1, k], ArrowLeft: [i, k - 1], ArrowRight: [i, k + 1] };
    if (e.key === "F2" || e.key === "Enter") { e.preventDefault(); if (at) edit(i, k); else setAt([0, 0]); }
    else if (move[e.key]) {
      e.preventDefault();
      setAt([Math.max(0, Math.min(t.rows.length - 1, move[e.key][0])), Math.max(0, Math.min(t.columns.length - 1, move[e.key][1]))]);
    }
  };
  return (
    <div class="value-table" tabIndex={0} aria-label="Value as table: arrow keys select a cell, F2 or Enter edits it" onKeyDown={onKeyDown}>
      <table>
        <thead><tr><th scope="col">#</th>{t.columns.map((c) => <th key={c} scope="col" title={c}>{c}</th>)}</tr></thead>
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i} class={i % 2 ? "odd" : undefined}>
              <td class="idx" title="Double-click to show in the tree" onDblClick={() => reveal(path.concat(i))}>{i}</td>
              {r.map((cell, k) => {
                const ed = editing?.cell?.row === i && editing.cell.col === t.columns[k];
                return (
                  <td key={k} class={`t-${t.types[i][k] || "none"}${at?.[0] === i && at[1] === k ? " cur" : ""}`} title={ed ? undefined : cell || undefined}
                    aria-selected={at?.[0] === i && at[1] === k} onClick={() => setAt([i, k])} onDblClick={() => edit(i, k)}>
                    {ed ? <CellEditor e={editing!} /> : cell}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Above this, JSON being edited is not coloured: re-colouring on every key press would make typing lag. */
const COLOUR_MAX = 200_000;

/**
 * The value being edited: Ctrl+Enter applies, Ctrl+S applies and saves the file, Escape cancels. JSON is coloured by a highlighted copy drawn behind the
 * textarea, whose own text is transparent; the copy follows the textarea's scrolling.
 */
function Editor({ e }: { e: PanelEdit }) {
  const ref = useRef<HTMLTextAreaElement>(null), back = useRef<HTMLPreElement>(null);
  const tokens = useMemo(() => (e.mode === "json" && e.text.length <= COLOUR_MAX ? jsonTokens(e.text) : null), [e.mode, e.text]);
  const sync = () => {
    if (back.current && ref.current) { back.current.scrollTop = ref.current.scrollTop; back.current.scrollLeft = ref.current.scrollLeft; }
  };
  useEffect(() => ref.current?.focus(), []);
  useLayoutEffect(sync, [tokens]); // typing can scroll the textarea without a scroll event reaching us first
  const onKeyDown = (k: KeyboardEvent) => {
    if (k.key === "Enter" && (k.ctrlKey || k.metaKey)) { k.preventDefault(); saveEdit(); }
    else if ((k.ctrlKey || k.metaKey) && k.key.toLowerCase() === "s") { k.preventDefault(); k.stopPropagation(); saveEdit(true); }
    else if (k.key === "Escape") { k.preventDefault(); panelEdit.value = null; }
  };
  return (
    <>
      <div class="value-edit-wrap">
        {tokens && (
          <pre ref={back} class="value-edit-colour" aria-hidden="true">
            {/* The trailing newline keeps the copy as tall as the textarea when the text ends in a line break. */}
            {tokens.map((t, i) => (t.cls ? <span key={i} class={t.cls}>{t.text}</span> : t.text))}{"\n"}
          </pre>
        )}
        <textarea ref={ref} class={`value-edit${tokens ? " coloured" : ""}`} spellcheck={false} value={e.text} readOnly={e.saving}
          aria-label={e.mode === "string" ? "Edit text" : "Edit JSON"} aria-invalid={e.error !== null}
          aria-describedby={e.error !== null ? "value-edit-error" : undefined} onScroll={sync}
          onInput={(x) => { panelEdit.value = { ...e, text: x.currentTarget.value, error: null }; }} onKeyDown={onKeyDown} />
      </div>
      {e.error !== null && <p id="value-edit-error" class="value-error" role="alert">{e.error}</p>}
    </>
  );
}

/**
 * The full value of the selection in the tree, table or results: arrays as a table (or JSON), objects as coloured JSON,
 * the rest as wrapped text. "Open" puts all of it in an editor tab; "Edit" changes it (Ctrl+S saves the file).
 */
export function ValuePanel() {
  // An edit inside a table cell is shown there; the panel keeps showing the value.
  const target = valueTarget(), pv = panelValue.value, s = pv?.shown, cellEdit = panelEdit.value?.cell;
  const editing = cellEdit ? null : panelEdit.value, panelCellEdit = cellEdit?.in === "panel" ? panelEdit.value : null;
  // Tree targets are row indexes, and an edit changes values in every view: `version` re-reads the value.
  const key = target && JSON.stringify(target), gen = version.value;

  // Another value in the panel: an edit in its table's cell would sit on the wrong value (it still saves to its own path).
  useEffect(() => { if (panelEdit.peek()?.cell?.in === "panel") panelEdit.value = null; }, [key]);
  const [height, setHeight] = useState(180);
  const asJson = s && (s.type === "object" || s.type === "array" || s.embedded);
  const mode = s?.table && panelMode.value === "table" ? "table" : "json";

  useEffect(() => {
    if (target) requestValue(target);
    else panelValue.value = null;
  }, [key, gen]);

  const resizeStart = (e: PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement, y0 = e.clientY, h0 = height;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => setHeight(clampHeight(h0 + y0 - m.clientY));
    el.onpointerup = () => { el.onpointermove = null; el.onpointerup = null; };
  };
  const resizeKey = (e: KeyboardEvent) => {
    const d = e.key === "ArrowUp" ? 16 : e.key === "ArrowDown" ? -16 : 0;
    if (!d) return;
    e.preventDefault();
    setHeight((h) => clampHeight(h + d));
  };

  return (
    <section class="value-panel" style={{ height: `${height}px` }} aria-label="Value">
      <span class="resize-h" role="separator" aria-orientation="horizontal" aria-label="Resize value panel" tabIndex={0}
        aria-valuenow={height} aria-valuemin={MIN_H} onPointerDown={resizeStart} onKeyDown={resizeKey} />
      {editing ? (
        <div class="value-head">
          <span class="title">Editing</span>
          <span class="meta" title={formatJsonPath(editing.path)}>
            {formatJsonPath(editing.path)} · {editing.mode === "string" ? "text" : "JSON"} · Ctrl+Enter applies · Ctrl+S saves the file
          </span>
          <span class="actions">
            <button type="button" class="primary" disabled={editing.saving} onClick={() => saveEdit()}>
              <span class="codicon codicon-save" aria-hidden="true" /> {editing.saving ? "Applying…" : "Apply"}
            </button>
            <button type="button" disabled={editing.saving} onClick={() => { panelEdit.value = null; }}>Cancel</button>
          </span>
        </div>
      ) : (
      <div class="value-head">
        <span class="title">Value</span>
        {s?.table && (
          <div class="seg" role="group" aria-label="Show array as">
            <button type="button" aria-pressed={mode === "table"} onClick={() => { panelMode.value = "table"; }}>
              <span class="codicon codicon-table" aria-hidden="true" /> Table
            </button>
            <button type="button" aria-pressed={mode === "json"} onClick={() => { panelMode.value = "json"; }}>
              <span class="codicon codicon-json" aria-hidden="true" /> JSON
            </button>
          </div>
        )}
        <span class="meta" role="status">{s ? panelMeta(s, mode) : ""}</span>
        <span class="actions">
          {s?.table && s.table.total > 0 && (
            <button type="button" title="Show the whole array in the Table view, with sorting and filters"
              onClick={() => toWorker({ t: "table", path: pv!.path })}>
              <span class="codicon codicon-table" aria-hidden="true" /> <span class="btn-label">Open as Table</span>
            </button>
          )}
          <button type="button" disabled={!target || !s} title="Change this value"
            onClick={() => target && startEdit(target)}>
            <span class="codicon codicon-edit" aria-hidden="true" /> <span class="btn-label">Edit</span>
          </button>
          <button type="button" disabled={!target || !s} title="Copy the whole value"
            onClick={() => target && toWorker({ t: "copy", what: "value", ...target })}>
            <span class="codicon codicon-copy" aria-hidden="true" /> <span class="btn-label">Copy</span>
          </button>
          <button type="button" disabled={!target || !s} title="Open the whole value in an editor tab"
            onClick={() => target && toWorker({ t: "open", ...target })}>
            <span class="codicon codicon-go-to-file" aria-hidden="true" /> <span class="btn-label">Open</span>
          </button>
          <button type="button" aria-label="Close value panel" title="Close value panel" onClick={() => { panelOpen.value = false; }}>
            <span class="codicon codicon-close" aria-hidden="true" />
          </button>
        </span>
      </div>
      )}
      {editing ? <Editor e={editing} />
        : !s ? <p class="empty">{pv === null ? "Nothing selected here." : "…"}</p>
        : mode === "table" && s.table!.total > 0 ? <MiniTable t={s.table!} path={pv!.path} editing={panelCellEdit} />
        : asJson ? <JsonText text={s.text} />
        : <pre class={`value-text t-${s.type}`} tabIndex={0} aria-label="Value text">{s.text}</pre>}
    </section>
  );
}
