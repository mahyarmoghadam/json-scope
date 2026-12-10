# 0.10 Go to path — design

Roadmap item 1 (approved). The owner said "go" to the proposal; the details below are my calls.

## Why

A path (from a log, API docs, code, or JSON Scope's own Copy Path) should take you straight to its value. Today the
JSONPath search reaches it through a one-row results list, and the tree's internal reveal does nothing for a path that
does not exist.

## Goals

- `Ctrl+G` (also on macOS, as VS Code's Go to Line) in a JSON Scope editor, and **Go to Path** in the Command Palette, open
  a VS Code input box. It starts with the last path typed in this session. Syntax errors show while you type.
- Accepted forms: `$.orders[3].customer`, `$['a b'][0]`, `$["a b"]`, `data.orders[3]` (Copy JS Path), `orders[3].customer`,
  `orders.3.customer`, JSON Pointer `/orders/3/customer` (`~0`, `~1`). `$` or `data` alone is the root.
- Enter: the tree shows and selects the value, its parents expanded.
- A path that does not exist: the tree goes to the deepest part that exists, and a note says what is missing:
  `No "customer" in $.orders[3]`, `$.orders has 2 items: no [5]`, `$.orders[3].id is a number: no ".x"`.
- A number segment on an object means that key (`orders.3` and `/orders/3` work on arrays and objects alike).

## Non-goals

- Wildcards, filters, `..`: refused with "Use JSONPath search for wildcards and filters".
- An editable breadcrumb (roadmap: breadcrumb and path bar merged, later).

## Anti-goals

- `Ctrl+G` taken when focus is outside the JSON Scope editor (terminal, panels, sidebars).
- One key press doing two things (0.9 lesson: VS Code also hands webview keys to its keybindings). Ctrl+G has only the
  host keybinding; the webview does not handle it.

## How

- `src/core/path.ts`: `parsePath(text): Seg[] | { error: string }`; `resolvePath(root, path): { path: Seg[]; missing?: string }`
  (the deepest existing prefix with normalized segments, and the note). Big numbers (`JSON.rawJSON`) are values, not objects.
- Host: command `jsonScope.goToPath` → `showInputBox` (validateInput: parsePath) → `{ t: "goTo", path }` to the active
  view. Keybinding `ctrl+g`, when `activeCustomEditorId =~ /^jsonScope\./ && !panelFocus && !sideBarFocus && !auxiliaryBarFocus`.
- Webview: shows the tree, sends `{ t: "goTo", path }` to the worker. Worker: resolvePath, reveal, `changed` with `focus` and
  `note` (missing); the webview shows the note.
