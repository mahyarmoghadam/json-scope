# 0.6 Structural editing: delete, rename, add — design

Status: draft for the owner's approval · Branch `feat/structural-edit` (from v0.5.0) · Release 0.6.0

## Intent

Today JSON Scope can change a value. 0.6 adds the three edits that change the shape of the data: **delete** a key or an
array item, **rename** a key, **add** a property or an item. One node at a time, from the right-click menu or a key.

The owner's words: handling very large JSON files is one of the main goals of the extension, so Delete, Rename and Add
must not re-parse the file or freeze the view for seconds. Tree, Table, Search, Selection and Undo/Redo must stay
consistent after every operation. **Performance and correctness are equally important.**

## Goals

- Delete, rename and add one node at a time, in `.json` and `.jsonl`, from the tree, the table and search results.
- Each operation changes only that spot in the file text (commas included); the rest of the file stays byte-for-byte.
- Each operation is one undo step (`Ctrl+Z` / `Ctrl+Y`), marks the tab unsaved and saves with `Ctrl+S`, like 0.4 edits.
- The view updates without re-parsing: the worker changes only the affected node.
- Fast at any supported size (up to 500 MB): see Performance targets.

## Non-goals

- Selecting several nodes and deleting them at once (owner: one at a time is fine). Move, drag, duplicate, cut/paste.
- Renaming a table column across all rows. Inserting at an arbitrary position (adds go at the end of the container).
- Comments and JSON5 (0.8). Format/Minify/Sort (0.7). Editing inside an invalid JSONL line (it can be deleted, or
  replaced whole as in 0.4).

## Anti-goals (a failure even if it works)

- A delete/rename/add that re-parses the file or freezes the view for seconds.
- An operation applied to the wrong node (an index that shifted, a stale path).
- The file reformatted beyond the touched spot, or undo restoring different text than was there.
- Tree, table, search results or the value panel showing data that no longer matches the file.

## Approaches (owner chose B)

- **A. Re-read the whole file after each operation**, reusing 0.5's keep-place reload. Least code, correct by
  construction, but a full parse per Delete: ~1–2 s at 100 MB, several seconds near 500 MB. Rejected: anti-goal 1.
- **B. Change only the affected node (chosen).** The host edits the text at that spot; the worker removes, renames or
  inserts that one node in its data and tree, shifts what follows, and keeps table, search and selection in step. Undo
  runs the inverse operation. Instant at any size; more code, each part small and testable.
- **C. jsonc-parser `modify`** for the text side. Rejected: it builds a full syntax tree of the file (many times the
  file size in memory) on every call.

Input UI (owner agreed): Rename and Add use **VS Code's native input box**. Rename is prefilled with the current key.
The value for Add must be valid JSON; the input box shows the error as you type and nothing changes until it is valid.

## What the user sees

Right-click menu (VS Code's webview context menu, next to the Copy entries) and keys (ignored while typing in a box):

| Where | Entry | Key | Shown when |
|---|---|---|---|
| Tree row, search result | **Delete** | `Delete` | not the root |
| Tree row, search result | **Rename Key…** | `F2` (tree only; `F2` in the table still edits a cell) | the row is an object member |
| Tree row, search result | **Add Property…** | `Insert` | the row is an object |
| Tree row, search result | **Add Item…** | `Insert` | the row is an array |
| Table cell | **Delete Row** | `Delete` | always |
| Table cell | **Add Row…** | `Insert` | always |

- `Insert` on a leaf row adds to its parent (Add Property or Add Item by the parent's type).
- *(Builder's call.)* The tree has no row for the root, so every top-level row's menu also has **Add at Top Level…**
  (JSON root object or array) — **Add Line…** in JSONL — which adds to the root.
- **Add Property**: input box 1 "Key" (empty), then input box 2 "Value (JSON)" prefilled `null`. Esc at either step
  cancels. **Add Item** / **Add Row**: one "Value (JSON)" box; Add Row is prefilled with an object of the table's
  columns set to `null` (e.g. `{"id": null, "name": null}`), Add Item with `null`.
- **Rename Key**: one box, prefilled with the key, text selected. A key is any string (typed raw, stored
  JSON-escaped). Same name → nothing happens.
- Refused with a message, nothing changed:
  - a key that already exists in that object (Rename, Add Property): `"<key>" already exists in this object.`;
  - a key that appears twice in the file's object (Delete, Rename of it): `This object has "<key>" twice. Edit it as text.`
    (JSON.parse keeps the last one, so changing either would show surprising results);
  - add or rename inside an invalid JSONL line.
- No confirmation on Delete: it is one `Ctrl+Z` away.
- Undo/redo labels: `Delete $.users[3]`, `Rename $.a to "b"`, `Add $.users[5]`.

### Where the selection goes

- **Delete**: the next sibling; if none, the previous one; if none, the parent. In the table, the row that moved up into
  the deleted row's place (or the new last row).
- **Rename**: the renamed row stays selected.
- **Add**: the new node is selected and scrolled into view (its parent expanded). In the table, the new row, wherever
  the current sort puts it; if a filter hides it, the selection stays and a note says
  `The new row is hidden by a filter.`
- **Undo/redo**: the restored (or re-removed) node's place, by the same rules.
- *(Builder's call.)* **From a search result** the view stays on the results: Delete selects the next hit (the list is
  updated in place); Rename keeps the hit selected if it still matches, else the next one; Add keeps the results and
  selects the new node in the tree (seen when switching to the tree).
- The value panel always shows the selected node after an operation (re-read, as after an edit today).

## How it works

### Text side (host, `src/core`)

New pure functions next to `editAt` in `src/core/edit.ts`, each returning a `TextEdit` (offset, length, content) or a
refusal reason:

- **delete**: remove the member/item with exactly one separating comma and the whitespace that belonged to it, so the
  remaining members keep their layout. Not last → from its start to the next member's start; last → from the end of
  the previous member to its own end; only one → the container becomes `{}` / `[]`.
- **rename**: replace only the key's string token (`"old"` → `"new"`, JSON-escaped).
- **insert at end of container**: after the last member, `,` + the separator the siblings use (same line or a new line
  with the siblings' indent) + `"key": ` (objects) + the value as typed (the input box is one line). Empty container in
  a multi-line file → expanded with the parent's indent plus the file's indent unit (detected from the file; 2 spaces if
  none); in a one-line container or JSONL line → inline. The file's line endings (LF/CRLF) are used.
- **JSONL**: deleting a top-level item deletes its line including the line break; Add Item at the root appends a line
  (with a line break before it if the file does not end with one). Inside a line, the JSON rules above, one line.

**Fast locator (required).** Finding a node's text today (`locate`, a full jsonc-parser `visit`) takes ~0.8 s for the
first item and ~1.3 s for the last item of a 100 MB file (measured), ~6 s at 500 MB, and every value edit pays it. 0.6
replaces it with a hand-written scanner that walks only along the target path: inside a container it skips each
non-target member by string- and bracket-aware scanning (no callbacks, no path arrays), and stops as soon as the target
(and what the operation needs around it: previous/next separator, key token, container end) is found. It also detects
a duplicate of the target key in the same object. Value edits (0.4) use it too. JSONL's n-th-line lookup is replaced by
an `indexOf("\n")` scan (no `split`).

### Undo/redo (host, `provider.ts`)

As in 0.4: one `EditRecord` (offset, oldText, newText) per operation, applied and reverted exactly in stack order; the
per-document queue serializes them with edits, saves and disk checks; `doc.changes` counts them for the dirty state
(0.5). New: each record also carries the **worker operation** and its **inverse**, sent to the webview as `edited`
(redo: the operation; undo: the inverse):

| Operation | Inverse |
|---|---|
| `remove(path)` | `insert(parentPath, index, key?, valueText)` — the removed node's position, key and exact text |
| `insert(parentPath, index, key?, valueText)` | `remove(parentPath + key-or-index)` |
| `rename(parentPath, from, to)` | `rename(parentPath, to, from)` |

`index` is the position among the container's members (objects keep key order: a re-inserted key goes back to its old
place). The 0.4 refusal stays: if the text at `offset` is not what the record expects, the undo is refused with the
existing warning.

*(Builder's call.)* **Generation guard.** The text check proves nothing for a delete (its new text is empty). So the
document gets a generation number, bumped whenever its text is dropped and re-read (Revert, Reload, auto-reload:
`forget()`); each record keeps the generation it was made in, and undo/redo of a record from an older generation is
refused with the same warning. This also covers 0.4 value edits, whose positional check could match by accident after
a reload.

*(Builder's call.)* **Undo of a delete does not parse.** The worker keeps each removed value (keyed by the record) while
the record can still be undone, and re-inserts that object; it parses `valueText` only if it no longer has it (after a
reload, which the generation guard refuses anyway). This costs no memory beyond what the file used before the delete
(the value is simply not freed yet); the kept values are dropped on reload, revert and close.

### Worker (`handler.ts`, `tree.ts`)

Applies the operation to its data without parsing anything but the inserted value:

- **Data**: arrays `splice`; objects rebuilt in key order only for insert-at-position and rename (O(keys of that one
  object)); JSONL root is the array of lines (an invalid line re-inserted by undo goes through `invalidLine`, as 0.4's
  edit fallback does).
- **Tree** (new `TreeModel` methods, each O(rows affected)): remove the node's rows (its subtree); insert one row (or
  the restored subtree collapsed) at the position; rename the row's key. Visible siblings after the change point get
  their index (`seg`/`key`) shifted ±1. JSONL line labels after the change shift too, and invalid lines' stored line
  numbers after the change point move by ±1.
- **Table** (if one is open and the operation touches its array or one of its rows): rows change in place; the current
  sort/filter order is **updated, not recomputed** (a removed row leaves the order; an added row is placed by the
  current sort with a binary search and checked against the filters). A key that a rename or add brings into a row and
  that is not a column yet is **appended** to the columns; columns are never removed by an edit (an emptied column stays
  until the table is reopened). Value edits keep today's behaviour.
- **Search results**: the worker keeps the last query and its results.
  - Text search (plain or regex): updated in place. Delete drops hits under the path and shifts later indexes in hit
    paths; rename rewrites paths through the key and re-tests that key; add searches only the new node and merges its
    hits in document order. `total` is adjusted. The shown list keeps its selection (0.5's `rerun.keepSelection`).
  - JSONPath: re-run (a query can depend on positions and siblings, so only a re-run is correct). Only if results are
    showing; otherwise marked stale and re-run when results are shown again.
  - Value edits (0.4) refresh results the same way, which removes the README limitation "Search results are not
    refreshed after an edit."
- Replies `changed` with the new total and the selection (`focus`) by the rules above.

### Webview (`state.ts`)

- Sends an operation request to the host with the path of the selected row (or hit, or table row).
- **One operation at a time**: a request is not sent while the previous one has not come back as `changed`
  (keys pressed meanwhile are ignored); this is what keeps a fast double `Delete` from hitting a stale path.
- An open value editor or cell editor whose path is affected: under a removed node → closed with the note
  `The value you were editing was deleted.`; its path shifted (sibling removed/added, key renamed) → its path is
  updated, so Apply writes to the same node.

### Host commands and menus

New commands `jsonScope.delete`, `jsonScope.renameKey`, `jsonScope.addProperty`, `jsonScope.addItem`,
`jsonScope.deleteRow`, `jsonScope.addRow` (hidden from the Command Palette), contributed to `webview/context` with
`when` clauses on context keys that rows/hits/cells already set via `data-vscode-context` (add what is missing: node
type, whether it is root, whether its parent is an object). Keys in the webview post the same requests. The input boxes
run in the host (`showInputBox` with `validateInput`).

## Performance targets (verified by tests)

- Locating a node: ≤ 250 ms for the last item of a 100 MB pretty-printed file (today 1.3 s) — a `test:perf` case.
- Worker operation: ≤ 50 ms for delete and add on a 1,000,000-item array that is expanded in the tree and open as a
  sorted, filtered table — a `test:perf` case.
- No operation, nor its undo/redo, parses anything but the typed value (asserted in unit tests with a parse spy).

## Constraints

- Engine `^1.90`; files up to 500 MB; no new dependencies.
- Exact copy of new messages as written above.
- Release 0.6.0 is its own release: CHANGELOG summary, version bump, tag; push only with the owner's yes.

## Left to the builder

- Names of the new core functions, protocol message shapes and `TreeModel` methods.
- How the scanner is structured, as long as it meets the target and the duplicate-key check.
- Exact context-key names and `when` clauses.
- Test file layout.
