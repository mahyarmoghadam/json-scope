import { useEffect } from "preact/hooks";
import type { Row } from "../core/types";
import { deepExpand, hitPaths, hitPattern, hits, nodeContext, opKey, requestWindow, rowCache, select, selected, selectParent, toggle, toWorker, total, version, view } from "./state";
import { marked } from "./Results";
import { useViewport } from "./viewport";
import { keyAction, ROW_H } from "./virtual";

const INDENT = 16;

// A plain function, not a component: a row and its blank placeholder are then the same keyed <div>,
// so the focused DOM node survives the cache clear that follows every `changed`.
// `re`: the search pattern, marked in keys and previews; `hit`: the row is a listed search match.
function treeRow(row: Row, sel: boolean, re: RegExp | null, hit: boolean, pos?: number, size?: number) {
  const container = row.type === "object" || row.type === "array";
  return (
    <div
      key={row.index} role="treeitem" data-index={row.index} tabIndex={sel ? 0 : -1} class={hit ? "row hit" : "row"}
      aria-level={row.depth + 1} aria-selected={sel} aria-expanded={row.childCount > 0 ? row.expanded : undefined}
      aria-posinset={pos} aria-setsize={size}
      style={{ paddingLeft: `${row.depth * INDENT}px`, "--depth": row.depth }}
      // Read by VS Code's webview/context menu (package.json) and passed to the jsonScope.copy* commands.
      data-vscode-context={JSON.stringify({ webviewSection: "row", index: row.index, hasKey: row.key !== null, ...nodeContext(row.path, row.type), preventDefaultContextMenuItems: true })}
      onContextMenu={() => select(row.index)}
      onClick={() => select(row.index)} onDblClick={() => row.childCount > 0 && toggle(row.index, !row.expanded)}
    >
      {row.childCount > 0
        ? <span class={`twisty codicon codicon-chevron-right${row.expanded ? " open" : ""}`} aria-hidden="true"
            onClick={(e) => { e.stopPropagation(); select(row.index); toggle(row.index, !row.expanded); }}
            onDblClick={(e) => e.stopPropagation()} />
        : <span class="twisty" aria-hidden="true" />}
      {row.key !== null && <span class="key">{typeof row.key === "string" ? marked(row.key, re) : row.key}</span>}
      {container && <span class="count">{row.type === "array" ? `[${row.childCount}]` : `{${row.childCount}}`}</span>}
      {row.preview && <span class={`value t-${row.type}`} title={row.preview}>{marked(row.preview, re)}</span>}
    </div>
  );
}

export function Tree() {
  const sel = selected.value, cache = rowCache.value, n = total.value, re = hits.value ? hitPattern.value : null, listed = hitPaths.value;
  const { ref, focusPending, onScroll, start, end, page } = useViewport(n, sel);

  useEffect(() => requestWindow(start, end), [start, end, version.value]);

  const onKeyDown = (e: KeyboardEvent) => {
    // Back to the results a revealed hit came from.
    if (e.key === "Escape" && hits.peek()) { e.preventDefault(); view.value = "results"; return; }
    const key = e.ctrlKey || e.metaKey ? `Mod+${e.key.toLowerCase()}` : e.key;
    // Read live values, not this render's closure: keys can arrive before the next render.
    const sel = selected.peek(), row = rowCache.peek().get(sel);
    if (row && opKey(e, row.path, row.type, true)) return;
    const a = keyAction(key, row);
    if (!a) return;
    e.preventDefault();
    // Only selection moves pull focus along; otherwise the deep-expand confirm bar would lose its focus.
    const move = (i: number) => { focusPending.current = true; select(i); };
    switch (a) {
      case "up": return move(sel - 1);
      case "down": case "child": return move(sel + 1);
      case "pageUp": return move(sel - page);
      case "pageDown": return move(sel + page);
      case "home": return move(0);
      case "end": return move(total.peek() - 1);
      case "expand": return toggle(sel, true);
      case "collapse": return toggle(sel, false);
      case "toggle": return toggle(sel, !row!.expanded);
      case "deep": return deepExpand(sel);
      case "copy": return toWorker({ t: "copy", index: sel, what: "value" });
      case "parent":
        focusPending.current = true;
        // A no-op (top level) must not leave the flag set to steal focus on a later render.
        return void selectParent(sel).then((moved) => { if (!moved) focusPending.current = false; });
    }
  };

  // Parents found inside the window give aria-setsize/posinset; otherwise they are omitted (unknown).
  const items = [];
  const stack: { row: Row; seen: number }[] = [];
  for (let i = start; i < end; i++) {
    const row = cache.get(i);
    if (!row) {
      stack.length = 0;
      items.push(<div key={i} data-index={i} class="row" tabIndex={i === sel ? 0 : -1} />);
      continue;
    }
    while (stack.length && stack[stack.length - 1].row.depth >= row.depth) stack.pop();
    const parent = stack[stack.length - 1];
    items.push(treeRow(row, i === sel, re, listed.has(JSON.stringify(row.path)), parent && ++parent.seen, parent?.row.childCount));
    stack.push({ row, seen: 0 });
  }

  return (
    // shortcut: Chromium caps element height near 33.5M px (~1.5M rows); scale scroll offsets if deep-expanded giant files need more.
    <div ref={ref} class="tree" role="tree" aria-label="JSON tree" tabIndex={sel >= start && sel < end ? -1 : 0}
      onScroll={onScroll} onKeyDown={onKeyDown}>
      <div class="spacer" style={{ height: `${n * ROW_H}px` }}>
        <div class="window" style={{ transform: `translateY(${start * ROW_H}px)` }}>{items}</div>
      </div>
    </div>
  );
}
