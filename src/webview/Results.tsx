import { useEffect } from "preact/hooks";
import type { HitList } from "../core/types";
import { countText, matchParts } from "./query";
import { hitPattern, hits, nodeContext, opKey, rerun, resultSel as sel, reveal, searching, version } from "./state";

const marked = (text: string, re: RegExp | null) =>
  matchParts(text, re).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text));
import { useViewport } from "./viewport";
import { keyAction, moveIndex, ROW_H } from "./virtual";

let shown: HitList | null = null;

export function Results() {
  const list = hits.value, items = list?.items ?? [], re = hitPattern.value;
  void version.value; // the menu context carries it
  const cur = Math.min(sel.value, Math.max(0, items.length - 1));
  const { ref, focusPending, onScroll, start, end, page } = useViewport(items.length, cur);

  // New results start at the top; the same results shown again keep their selection (useViewport scrolls to it).
  useEffect(() => {
    if (list === shown) return;
    shown = list;
    // The same query re-run after the file reloaded: keep the selected result and the scroll position.
    if (rerun.keepSelection) {
      rerun.keepSelection = false;
      sel.value = Math.min(sel.peek(), Math.max(0, items.length - 1));
      return;
    }
    sel.value = 0;
    ref.current!.scrollTop = 0;
  }, [list]);

  const onKeyDown = (e: KeyboardEvent) => {
    const all = hits.peek()?.items ?? [], s = Math.min(sel.peek(), all.length - 1);
    if (e.key === "Enter" && all[s]) { e.preventDefault(); return reveal(all[s].path); }
    if (all[s] && opKey(e, all[s].path, all[s].type, false)) return;
    const a = keyAction(e.key, undefined), i = a && moveIndex(a, s, page, all.length);
    if (i === null || i < 0) return;
    e.preventDefault();
    focusPending.current = true;
    sel.value = i;
  };

  const rows = [];
  for (let i = start; i < end; i++) {
    const h = items[i];
    rows.push(
      <div key={i} role="option" data-index={i} class="row result" tabIndex={i === cur ? 0 : -1}
        aria-selected={i === cur} aria-posinset={i + 1} aria-setsize={items.length}
        // Read by VS Code's webview/context menu (package.json) and passed to the jsonScope.copy* commands.
        data-vscode-context={JSON.stringify({ webviewSection: "row", hasKey: h.path.length > 0, ...nodeContext(h.path, h.type), preventDefaultContextMenuItems: true })}
        onContextMenu={() => { sel.value = i; }}
        // Click selects (the value panel shows it, arrow keys move on); the icon, double-click or Enter shows it in the tree.
        onClick={() => { sel.value = i; }} onDblClick={() => reveal(h.path)}>
        <span class="key">{marked(h.pathText, re)}</span>
        <span class="value" title={h.snippet}>{marked(h.snippet, re)}</span>
        {/* Out of the tab order: Enter does the same from the keyboard. */}
        <button type="button" class="reveal" tabIndex={-1} aria-label="Show in tree" title="Show in tree (Enter)"
          onClick={(e) => { e.stopPropagation(); reveal(h.path); }}>
          <span class="codicon codicon-list-tree" aria-hidden="true" />
        </button>
      </div>,
    );
  }

  return (
    <section class="results">
      <p class="count-text" aria-live="polite">{searching.value ? <><span class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true" /> Searching…</> : list ? countText(list) : ""}</p>
      <div ref={ref} class="list" role="listbox" aria-label="Matches" tabIndex={cur >= start && cur < end ? -1 : 0}
        onScroll={onScroll} onKeyDown={onKeyDown}>
        <div class="spacer" style={{ height: `${items.length * ROW_H}px` }}>
          <div class="window" style={{ transform: `translateY(${start * ROW_H}px)` }}>{rows}</div>
        </div>
      </div>
    </section>
  );
}
