# 0.12 — Editable path bar and keyboard shortcut help

Roadmap item 1: "Keyboard shortcut help, and the breadcrumb and path bar merged into one." The owner picked option A
(editable breadcrumb) on 2026-12-21.

## Why

- The Tree view shows the selected path twice: the breadcrumb at the top (`$ › orders › [3] › customer`) and the
  path text in the footer (`$.orders[3].customer`). One bar is enough, and it can take a typed path (0.10's Go to Path
  design deferred "an editable breadcrumb" to this release).
- Shortcuts are listed only in the README. People should find them in the editor.

## Goals

- One bar at the top of the Tree view: the breadcrumb, then the type and size, then the four copy buttons. The footer
  goes away.
- The breadcrumb's ancestors still navigate on click. Clicking the bar (or Enter on the current crumb) turns it into a
  text box that takes a path with the same syntax, validation and navigation as `Ctrl+G`.
- A shortcut help dialog listing every shortcut the code handles, in three groups: Navigate, Search, Edit. Opened by
  `?`, a toolbar button and **JSON Scope: Keyboard Shortcuts**. `Esc` closes it.

## Non-goals

- Changing `Ctrl+G` (it keeps VS Code's input box and its last-path memory).
- A path bar in the Table or Results views (the breadcrumb and footer are Tree-only today; that stays).
- Path suggestions or autocompletion while typing.
- Rebinding shortcuts.

## Anti-goals

- `?` doing anything while someone types: in the search box, the path box, table filters, the value editor, a cell
  editor, a select, or anything contenteditable.
- A key press doing two things (0.9 lesson: VS Code also hands webview keys to its keybindings). The new command has
  no keybinding; `?` is the view's own key.
- Losing any of today's behaviour: ancestor clicks, copy buttons and their disabled state, type and size text, the
  "…" while ancestors load, `line N` crumbs for invalid JSONL lines, Go to Path's notes for missing parts.

## Approaches (picked: A)

- **A. Editable breadcrumb (picked).** Crumbs become a text box on click or Enter; the footer merges into the bar.
- B. Read-only merge: one bar, no typing. Half the work, but Go to Path stays hidden behind `Ctrl+G`.

## Component structure

- `src/webview/PathBar.tsx` (replaces `Breadcrumbs.tsx` and `Inspector.tsx`): `<div class="pathbar">` holding
  - the crumbs `<nav aria-label="Path">`, or the path `<input>` while editing;
  - the meta text (`object · 4 keys`), moved from the footer;
  - the four copy buttons, moved from the footer, icons with `aria-label` and a tooltip (labels hidden: the path
    needs the room).
- `src/webview/Help.tsx`: the dialog, a native `<dialog>` opened with `showModal()` (focus trap, `Esc`, backdrop
  and focus return come from the platform).
- `src/webview/shortcuts.ts`: the shortcut list (`SHORTCUTS`, grouped) and `keyText(keys, mac)` (`Mod` → `Cmd` on
  macOS, `Ctrl` elsewhere), and `isTyping(target)` (inside an input, textarea, select or contenteditable).
- `src/webview/state.ts`: `helpOpen` signal; `goToTyped(text): string | null` (validates with `pathsOf`, sends
  `goTo` and shows the tree, or returns the error); the host command `shortcuts` opens the help.
- Toolbar: a keyboard button (`codicon-keyboard`, `aria-haspopup="dialog"`) next to **Value**; the window key
  handler there also opens the help on `?`.
- Host: command `jsonScope.showShortcuts` ("Keyboard Shortcuts", category JSON Scope) posts
  `{ t: "command", name: "shortcuts" }` to the active view. No keybinding.

## Interaction

Path bar, view mode:
- `$`, then the crumbs. Ancestors are buttons that go to that node (as today). The current crumb is a button too: its
  accessible name is "Edit path $.orders[3].customer"; click or Enter edits.
- A click on the bar's empty space edits.

Path bar, edit mode:
- A text box in place of the crumbs, filled with the current path as Copy Path writes it, all selected.
- As you type, an invalid path shows the same message as `Ctrl+G`'s box, below the bar (`role="alert"`,
  `aria-invalid`).
- Enter on a valid path: the tree goes there (same `goTo` message, so the same "No "x" in $.a" note and nearest
  parent), the crumbs come back and focus goes to the tree. Enter on an invalid path does nothing but keep the error.
- `Esc`: cancel, crumbs back, focus on the current crumb. Leaving the box (click elsewhere, Tab) also cancels.

Help:
- `?` anywhere in the editor except while typing (`isTyping`), with no Ctrl, Cmd or Alt. The toolbar button and the
  command do the same.
- A modal dialog titled "Keyboard shortcuts", a close button, then three sections (Navigate, Search, Edit), each a
  table of key and action. `Esc` or the close button closes it; focus goes back to where it was.
- Scrolls inside on short panes; width `min(640px, 100% - 32px)`.

## Shortcut list (from the handlers, not the README)

Navigate: `↑` `↓`; `←` `→`; `Enter` (tree: expand or collapse; results and table: show in tree); `*`; `Home` `End`
`PageUp` `PageDown`; `Ctrl+G`; `Enter` / `Esc` in the path bar; `Esc` in the tree (back to results); `←` `→` on a
column edge; `↑` `↓` on the value panel's edge; `?`.
Search: `Mod+F`; `Enter` and `Esc` in the search box; `F3` / `Shift+F3`.
Edit: `Mod+C`; `Delete`; `F2` (tree: rename; table: edit cell; double-click too); `Insert`; arrows and `F2`/`Enter`
in the value panel's table; `Mod+Enter` / `Esc` in the value editor; `Mod+S`; `Mod+Z` / `Mod+Y` (`Cmd+Shift+Z` on
macOS). `Ctrl+G` stays `Ctrl` on macOS (its keybinding has no `mac` variant).

## Tests

- Unit: `keyText`; `isTyping`; the three groups in order; every key in the README Keyboard table is in `SHORTCUTS`.
- State: `goToTyped` sends `goTo` with `pathsOf`'s readings and shows the tree; an invalid path returns the error and
  sends nothing; the host command `shortcuts` opens the help.
- Integration: `jsonScope.showShortcuts` is registered, has no keybinding, and runs in an open editor.
- Manual (demo data): the path bar (click, Enter, Esc, blur, invalid path, missing part, JSONL `line N`), the
  copy buttons, the help from all three entry points, `?` in every text box, narrow pane, high-contrast theme.

## Left to the builder

CSS details within the existing theme variables; the exact action wording in the list.
