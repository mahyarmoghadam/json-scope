import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { debounce, statsText } from "./query";
import { isTyping } from "./shortcuts";
import { clearQuery, exportCsv, focusQuery, helpOpen, hits, LARGE_BYTES, nextHit, note, panelOpen, queryError, queryMode, runQuery, showTable, stats, table, tableTarget, toggleFlat, view, type QueryMode } from "./state";

const MODES: { mode: QueryMode; label: string; placeholder: string }[] = [
  { mode: "search", label: "Search", placeholder: "Search keys and values" },
  { mode: "regex", label: "Regex", placeholder: "Regular expression" },
  { mode: "jsonpath", label: "JSONPath", placeholder: "$..Name, Enter to run" },
];

export function Toolbar() {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const later = useMemo(() => debounce(runQuery, 250), []);
  const mode = queryMode.value, m = MODES.find((x) => x.mode === mode)!, err = queryError.value, v = view.value, s = stats.value, h = hits.value;
  const canTable = tableTarget() !== null;
  // Each search scans the whole file: on large files only Enter runs it, so typing does not queue full scans.
  const onEnterOnly = (s?.bytes ?? 0) > LARGE_BYTES;

  useEffect(() => {
    // Ctrl/Cmd+F inside the webview: the host keybinding may not see keys while the webview has focus.
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") { e.preventDefault(); focusQuery("search"); }
      else if (e.key === "F3" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); nextHit(e.shiftKey ? -1 : 1); }
      // ? is typing in a text box (JSONPath filters use it), a shortcut anywhere else.
      else if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) { e.preventDefault(); helpOpen.value = true; }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); later.cancel(); };
  }, []);

  const onInput = (q: string) => {
    setText(q);
    if (!q) { later.cancel(); clearQuery(); }
    else if (queryMode.peek() !== "jsonpath" && !onEnterOnly) later(q);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); later.cancel(); runQuery(text); }
    else if (e.key === "Escape") {
      e.preventDefault();
      later.cancel();
      setText("");
      clearQuery();
      view.value = "tree";
    }
  };
  const clear = () => {
    later.cancel();
    setText("");
    clearQuery();
    input.current?.focus();
  };
  const onMode = (next: QueryMode) => {
    queryMode.value = next;
    later.cancel();
    queryError.value = null;
    if (text && next !== "jsonpath" && !onEnterOnly) runQuery(text);
  };

  return (
    <header class="toolbar">
      <div class="seg" role="group" aria-label="View">
        <button type="button" aria-pressed={v === "tree"} onClick={() => { view.value = "tree"; }}>
          <span class="codicon codicon-list-tree" aria-hidden="true" /> Tree
        </button>
        <button type="button" aria-pressed={v === "table"} disabled={!canTable} onClick={showTable}
          title={canTable ? "Show as Table" : "Select an array to show it as a table"}>
          <span class="codicon codicon-table" aria-hidden="true" /> Table
        </button>
        {h && (
          <button type="button" aria-pressed={v === "results"} onClick={() => { view.value = "results"; }}>
            <span class="codicon codicon-search" aria-hidden="true" /> Results ({h.total.toLocaleString("en-US")})
          </button>
        )}
      </div>
      <label class="sr-only" for="query-mode">Query mode</label>
      <select id="query-mode" value={mode} onChange={(e) => onMode(e.currentTarget.value as QueryMode)}>
        {MODES.map((x) => <option key={x.mode} value={x.mode}>{x.label}</option>)}
      </select>
      <div class="query">
        <label class="sr-only" for="query">{m.label}</label>
        <span class="codicon codicon-search" aria-hidden="true" />
        <input ref={input} id="query" type="text" spellcheck={false} autocomplete="off" value={text} placeholder={onEnterOnly && mode !== "jsonpath" ? "Press Enter to search" : m.placeholder}
          aria-invalid={err !== null} aria-describedby={err !== null ? "query-error" : undefined}
          onInput={(e) => onInput(e.currentTarget.value)} onKeyDown={onKeyDown} />
        {text && (
          <button type="button" class="clear" aria-label="Clear query" title="Clear (Escape)" onClick={clear}>
            <span class="codicon codicon-close" aria-hidden="true" />
          </button>
        )}
        {err !== null && <div id="query-error" class="query-error" role="alert">{err}</div>}
      </div>
      {/* Always mounted: a live region added together with its text is often not announced. */}
      <span class="note" role="status">{note.value}</span>
      <div class="seg">
        <button type="button" aria-pressed={panelOpen.value} title="Show the full selected value below"
          onClick={() => { panelOpen.value = !panelOpen.peek(); }}>
          <span class="codicon codicon-layout-panel" aria-hidden="true" /> <span class="btn-label">Value</span>
        </button>
      </div>
      {v === "table" && table.value && (
        <>
          <div class="seg">
            <button type="button" aria-pressed={!!table.value.flat} title="Show nested objects as columns (customer.address.city)" onClick={toggleFlat}>
              <span class="codicon codicon-list-flat" aria-hidden="true" /> <span class="btn-label">Flatten</span>
            </button>
          </div>
          <button type="button" class="secondary" title="Export the rows the table shows (its sort and filters) as CSV" onClick={exportCsv}>
            <span class="codicon codicon-export" aria-hidden="true" /> <span class="btn-label">Export CSV…</span>
          </button>
        </>
      )}
      <button type="button" class="secondary icon" aria-label="Keyboard shortcuts" aria-haspopup="dialog" title="Keyboard shortcuts (?)"
        onClick={() => { helpOpen.value = true; }}>
        <span class="codicon codicon-keyboard" aria-hidden="true" />
      </button>
      {s && <span class="stats">{statsText(s)}</span>}
    </header>
  );
}
