# 0.9 Search matches in the tree, F3 / Shift+F3 — design

Roadmap item 1 (approved). The owner said "go" without further questions: the calls below are mine.

## Why

Today a search shows a separate Results list; to see a match in context you open it in the tree, then `Esc` back to
the list for the next one. The tree itself shows nothing of the search. The goal: see matches where they are, and step
through them from the keyboard without going back to the list.

## Goals

- While a search (text or regex) has results, the matched text is highlighted in the tree's keys and value previews,
  the same way the Results list highlights it.
- Rows that are listed matches (any mode, JSONPath included) carry a match mark, so a match whose text is beyond the
  preview, or a JSONPath match, is still visible.
- `F3` / `Shift+F3` go to the next / previous match: select it in the tree (expanding its parents), from the Tree,
  Results or Table view, and from the search box. They wrap around. The Results list selection follows. A short note
  says "Match 3 of 120".
- After a new search, the first `F3` goes to the first match and the first `Shift+F3` to the last one. Opening a result from the list
  (Enter, double-click, the tree icon) makes it the current match, so `F3` continues from there.
- Clearing the search (Esc in the box, or emptying it) removes the highlights.

## Non-goals

- `F3` beyond the listed matches: the worker lists at most 1,000; `F3` steps through those. The note says so when the
  list is capped ("Match 3 of the first 1,000 (48,213 found)"). README Limitations line.
- No highlighting in the Table view or the value panel.
- No match count badge on collapsed parents.

## Anti-goals

- Typing in the tree or search box slows down (marking runs only on the ~50 visible rows).
- `F3` steals the key from VS Code when a JSON Scope editor is not active.

## How

- Webview state: `hitCursor` (index into the listed hits, -1 after new results; kept on a re-run that keeps the
  selection, clamped when hits change); `nextHit(dir)`; `revealHit(i)` used by the Results list; a computed set of
  listed hit paths for the tree.
- Tree rows mark key (string keys only) and preview with the existing `matchParts`, and add a `hit` class.
- Keys: host keybindings `f3` / `shift+f3` → `jsonScope.nextMatch` / `jsonScope.previousMatch` (when a JSON Scope
  editor is active), sent to the webview as commands; a webview keydown handler for the same keys (as for Ctrl+F).
- No hits: the note "No search results. Search first (Ctrl+F)."
