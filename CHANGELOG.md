# Changelog

## 0.14.0 — 2026-12-22

- **Flatten nested objects into table columns.** **Flatten** in the table's toolbar shows each nested object as columns of its keys, at every depth: `customer.name`, `customer.address.city`. Arrays and empty objects stay one column. Off by default; the choice is remembered per file and kept when the file changes on disk.
- Sorting, filters, cell editing, Copy Value and Copy Path, Add Row (prefilled with a nested template) and Export CSV all work on the flattened columns. Toggling keeps the selection and the sort and filters whose columns are still there.
- A table that would get more than 500 columns stays unflattened, with a warning.

## 0.13.0 — 2026-12-22

- **Export a table as CSV.** **Export CSV…** in the toolbar (or **JSON Scope: Export Table as CSV** in the Command Palette) saves the rows the table shows, in its sort and with its filters, with its columns in order. A notification says how many rows were written and offers to open the file.
- The CSV opens in Excel: UTF-8 with a BOM, standard quoting of commas, quotes and line breaks. Values are full, never cut; nested objects and arrays are written as JSON text, big numbers keep their digits, `null` is `null`, a missing key is empty and an empty string is `""`.
- A text value that starts like a spreadsheet formula (`=`, `+`, `-`, `@`) gets a leading `'`, so Excel shows it instead of running it.
- The file is written in the background: the view does not freeze on large tables.

## 0.12.0 — 2026-12-21

- **One path bar.** The Tree view's breadcrumb and bottom bar are now one bar at the top: the selected path (click a part to go there), its type and size, and the Copy Path, Copy JS Path, Copy Value and Copy Key buttons.
- **Type a path in the bar.** Click the bar, or press `Enter` on its last part, and type a path: the same forms and messages as **Go to Path** (`Ctrl+G`). `Enter` goes there, `Esc` cancels.
- **Keyboard shortcut help.** `?` (outside text boxes), the keyboard button in the toolbar or **JSON Scope: Keyboard Shortcuts** shows every shortcut, grouped into Navigate, Search and Edit.

## 0.11.0 — 2026-12-21

- **Remembers your place.** Reopen a file, or restart VS Code, and it comes back with the same nodes expanded, the same row selected and scrolled into view, and the same view (Tree or Table). Kept per file in the workspace, for the last 50 files.
- A remembered Table wins over the **Default View** setting; the setting decides for files you have not opened before.
- If the file changed meanwhile, the selection falls back to the nearest parent that still exists. A renamed or moved file starts fresh.

## 0.10.0 — 2026-12-10

- **Go to Path.** `Ctrl+G` in a JSON Scope editor (or **Go to Path** in the Command Palette): type or paste a path and the tree opens at its value. Accepts `$.orders[3].customer` and `$['a b']` (Copy Path), `data.orders[3]` (Copy JS Path), `orders[3].customer`, `orders.3.customer` and JSON Pointers such as `/orders/3/customer`. The box offers the last path again.
- A path that does not exist goes as far as it can and says what is missing (`$.orders has 2 items: no [5]`).
- `data.x` is read from the root first (Copy JS Path), then as a top-level `"data"` key, as API responses often have.

## 0.9.0 — 2026-12-10

- **Search matches in the tree.** While a search has results, the matched text is highlighted in the tree's keys and values, and matching rows carry a bar on the left (JSONPath matches too).
- **`F3` / `Shift+F3`** go to the next / previous match in the tree, from the tree, the results or the table, wrapping at the ends. A note shows "Match 3 of 120"; the results list follows. After opening a result from the list, `F3` goes on from it; deleting the current match does not skip the next one. Also in the Command Palette as **Next Match** / **Previous Match**.
- `F3` goes through the listed matches, at most the first 1,000.

## 0.8.0 — 2026-12-10

- **Comments and trailing commas (JSONC).** Files with `//` and `/* */` comments and trailing commas, such as `tsconfig.json` or VS Code's `settings.json`, open instead of showing the error view. Search, edit, rename, delete, add, undo and save work as in any JSON file.
- Comments stay in the file: an edit changes only its spot, and deleting a member takes only its own comments (the comment lines directly above it and the rest of its line). Line endings are kept.
- `.jsonc` and `.json5` files get **Open in JSON Scope**. Full JSON5 syntax (single quotes, keys without quotes) still shows the error view.
- Format, Minify and Sort Keys are refused on these files, since they would remove the comments.
- The error view no longer reports comments or trailing commas; it says when a comment is not closed.

## 0.7.0 — 2026-12-10

- **Format**, **Minify** and **Sort Keys**, from the editor's **…** menu or the Command Palette. Each asks whether to change this file (one undo step) or open the result in a new tab.
- Values are copied exactly as written: big numbers, `1.50`, string escapes and duplicate keys are kept. Format uses the file's own indent (a file on one line gets your editor's indent setting); Sort Keys sorts every object's keys and keeps the layout. Line endings and the final newline are kept.
- JSONL files are minified and sorted line by line, and invalid lines are left as they are. Format puts the lines into one formatted JSON array in a new tab.
- Built for large files: it runs in the background with a **Cancel** button, so VS Code stays responsive. Format and Minify leave the view as it is; Sort Keys reloads it and keeps your place. A result over 50 MB, too large for an untitled tab, is saved where you choose and opened in JSON Scope.
- Invalid JSON is refused with its line and column.
- README screenshots.

## 0.6.0 — 2026-12-10

- Delete, rename and add: right-click a row in the tree or search results for **Delete**, **Rename Key…**, **Add Property…** and **Add Item…**, or a table row for **Delete Row** and **Add Row…**. Top-level rows also have **Add at Top Level…** (**Add Line…** in JSONL files). Keys: `Delete`, `F2` (rename, in the tree) and `Insert` (on a value, adds to its parent).
- Rename and Add ask in VS Code's input box: Rename is prefilled with the key, and a value must be valid JSON before anything changes. New members go at the end of their object or array. A key that already exists is refused.
- Built for very large files: only the touched spot of the file changes (commas, indentation, line endings and the rest of the file stay as they were), and nothing is parsed again. The tree, the table with its sort and filters, search results and the selection follow at once, even on a million-row table.
- Each operation is one undo step. Undo puts back the exact text and the same data without re-reading the file. Undo is refused if the file was re-read from disk in the meantime.
- Search results now stay up to date after edits too.
- Finding a value in a large file is about five times faster, which also speeds up value edits.

## 0.5.0 — 2026-12-10

- When the file changes on disk (an API response regenerated, say), the view reloads by itself and keeps your place: expanded nodes, the selected node (or its nearest parent if it is gone), the table with its sort, filters and selected row, and your search, which runs again on the new content. An open value editor stays open.
- With unsaved edits, it asks first: **Reload** drops them and reloads (keeping your place), **Keep Mine** keeps them. If you later undo back to the saved state, the view catches up with the file.
- Your own Save never triggers a reload or the question.
- Writes in quick succession reload once. A file that is briefly invalid, deleted and written again, or locked while being written (Windows) recovers on the next change.
- A reload needs no more memory than opening the file.

## 0.4.0 — 2026-12-09

- Edits work like in any editor: applying an edit marks the tab as unsaved (●), and `Ctrl+S` writes it to the file. Only the changed values are written; formatting, line endings and the BOM stay as they were.
- Undo and redo (`Ctrl+Z` / `Ctrl+Y`, or the Edit menu) step through your edits, also past a save. Undo puts back the exact text that was there.
- **Revert File** drops unsaved edits, and unsaved edits survive closing and reopening VS Code (hot exit). **Save As** works.
- The value panel's **Save** button is now **Apply**. `Ctrl+S` in an open editor applies the edit and saves the file.
- **Open as Text** asks whether to save unsaved edits first.
- Saving asks before overwriting a file that changed on disk since JSON Scope read it.

## 0.3.0 — 2026-12-09

- The tree draws an indent guide for each level and puts a colon after each key, so deep nesting is easier to follow.
- Search and regex matches are highlighted in the results list, in both the path and the value.
- The query box has a search icon and a clear button.
- Table filters show a short "Filter…" placeholder, with the syntax in a tooltip. A column with an active filter is marked.
- Narrow editor panes: the toolbar wraps instead of clipping, button labels collapse to their icons (screen readers still read them), and the breadcrumb always shows the selected item.
- Loading and searching show a spinner, which stops when reduced motion is on.
- Each release now has a GitHub Release with these notes.

## 0.2.2 — 2026-12-09

- Tables (main and in the value panel) colour values by type, like the tree, stripe alternate rows, and mark the row under the mouse with an accent bar.
- The value panel's editor colours JSON as you type. Plain text, and values over 200,000 characters, stay uncoloured.

## 0.2.1 — 2026-12-09

- Search results: clicking a result selects it and shows its value in the value panel, so `↑` `↓` move through the results. A tree icon on the row, double-click or `Enter` reveals it in the tree.

## 0.2.0 — 2026-12-09

- Value panel below the tree, table and search results with the full value of the selection: arrays as a table (or JSON), objects as coloured JSON, text wrapped with real line breaks, and JSON stored inside a string shown formatted. **Open** puts the whole value in an editor tab.
- Edit values: **Edit** in the value panel, double-click or `F2` on a table cell, or double-click a cell in the panel's table. Saving writes only that value into the file and keeps the rest of its formatting, line endings and BOM. Invalid JSON is refused, and an invalid JSONL line can be fixed in place. There is no undo.
- Hover a cut-off value in a tree row, table cell or search result to see more of it.
- Double-clicking a table row now edits the cell; `Enter` still reveals the row in the tree.

## 0.1.0 — 2026-12-09

First release.

- Custom editor for `.json`, `.geojson`, `.jsonl`, `.ndjson` and `.jsonlines`, parsed in a worker off the UI thread.
- Virtualized tree with child counts, type-coloured values and previews of collapsed objects.
- Table view for JSONL and arrays of objects, with sort, column resize and per-column filters.
- Search (plain text or regex) and JSONPath queries, with a results list that reveals nodes in the tree.
- Breadcrumbs. Copy the path, JS path, value or key, also from the right-click menu on tree rows, search results and table cells.
- Error view that explains invalid JSON and links to the error in the text editor.
- Prompt to open large `.json` files in JSON Scope, a status bar item, and four settings.
- Files over 500 MB show a "too large" message instead of crashing.
