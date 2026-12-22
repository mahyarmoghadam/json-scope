# JSON Scope

A fast, free and open-source JSON and JSONL viewer for VS Code that stays responsive on large files.

At around 20 MB, VS Code's text editor turns off highlighting and folding. JSON Scope opens such files in a virtual tree and table instead. Parsing runs off the UI thread, so the editor never freezes.

![The tree view with the value panel showing the selected object](media/screenshots/tree.png)

![The table view of a JSONL file, filtered to errors and sorted by a column](media/screenshots/table.png)

![Search results with their paths and the match highlighted](media/screenshots/search.png)

## Features

- **Tree view.** Virtualized, so only visible rows are drawn. Indent guides for each level, child counts (`{14}`, `[128]`), type-coloured values and a one-line preview of collapsed objects.
- **Table view.** The default for JSONL, and available for any array of objects. Columns are the union of all keys. Click a header to sort, drag its edge to resize, and filter per column (`text`, `=x`, `!=x`, `>n`, `>=n`, `<n`, `<=n`). Invalid JSONL lines are flagged, never dropped.
- **Flatten.** **Flatten** in the toolbar turns nested objects into columns of their own: `customer.name`, `customer.address.city`. Arrays stay one column. Sorting, filters, editing, copying and Export CSV work on these columns too. The choice is remembered per file. Off by default; more than 500 columns stays unflattened.
- **Export CSV.** **Export CSV…** in the toolbar (or **Export Table as CSV** in the Command Palette) saves the rows the table shows, in its sort and with its filters, as a CSV file that opens in Excel: UTF-8, full values, nested objects and arrays as JSON text, missing keys empty. A text value that starts like a spreadsheet formula (`=`, `+`, `-`, `@`) gets a leading `'`, so Excel shows it instead of running it.
- **Value panel.** Shows the full value of the selected row, cell or result below the view: arrays as a table (or JSON), objects as coloured JSON, text wrapped with real line breaks. JSON stored inside a string is shown formatted. **Open** puts the whole value in an editor tab.
- **Editing.** Change a value from the value panel (**Edit**), or double-click a table cell (or press `F2`). Applying an edit marks the tab as unsaved (●), like any editor; `Ctrl+S` saves. Saving writes only the changed values; the rest of the file keeps its formatting, line endings and BOM. `Ctrl+Z` / `Ctrl+Y` undo and redo edits, also past a save. **Revert File** drops unsaved edits, and unsaved edits survive a restart of VS Code. Invalid JSON is refused, and an invalid JSONL line can be fixed in place. **Open as Text** asks to save unsaved edits first, and saving asks before overwriting a file that changed on disk.
- **Delete, rename and add.** Right-click a row (tree or search results) for **Delete**, **Rename Key…**, **Add Property…** and **Add Item…**, or a table row for **Delete Row** and **Add Row…**; top-level rows also have **Add at Top Level…** (**Add Line…** in JSONL). Keys: `Delete`, `F2` (rename, in the tree) and `Insert` (on a value, adds to its parent). Rename and Add ask in VS Code's input box; the value must be valid JSON. New members go at the end of their object or array. Only that spot of the file changes, even in very large files, with no re-parse: the tree, the table (its sort and filters too), search results and the selection follow at once. Each one is a single undo step.
- **Format, Minify and Sort Keys.** From the editor's **…** menu or the Command Palette. Each one asks whether to change this file (one undo step) or open the result in a new tab. Format uses the file's own indent (a file on one line gets your editor's indent setting), Minify puts it on one line, Sort Keys sorts the keys of every object and keeps the layout. Values are copied exactly as written: big numbers, `1.50`, escapes and duplicate keys are kept. JSONL files are minified and sorted line by line; Format puts their lines into one formatted JSON array in a new tab. A result over 50 MB is too large for an untitled tab: you choose where to save it, and it opens in JSON Scope. It runs in the background with a **Cancel** button, so VS Code stays responsive on large files.
- **Auto-reload.** When the file changes on disk (an API response regenerated, say), the view reloads and keeps your place: expanded nodes, the selected node, the table with its sort and filters, and your search. With unsaved edits it asks first: **Reload** drops them, **Keep Mine** keeps them; saving still asks before overwriting.
- **Search.** Matches keys and values, case-insensitive, with an optional regex mode. Each result shows its path, with the match highlighted. Click a result or move with `↑` `↓` to see its value in the value panel; the tree icon, double-click or `Enter` reveals it in the tree. While a search has results, its matches are highlighted in the tree too, and `F3` / `Shift+F3` go to the next or previous match.
- **Go to Path.** `Ctrl+G` (or **Go to Path** in the Command Palette) and type or paste a path: `$.orders[3].customer`, `data.orders[3]` (as Copy Path and Copy JS Path write them), `orders.3.customer` or a JSON Pointer such as `/orders/3/customer`. The tree opens at the value. If part of the path does not exist, it goes as far as it can and says what is missing. You can also click the path bar (or press `Enter` on its last part) and type a path there.
- **Remembers your place.** Open a file again, after closing it or restarting VS Code, and it comes back as you left it: the same nodes expanded, the same node selected, and the same view (Tree, or Table on the same list). Kept per file for the 50 files you opened most recently in the workspace.
- **JSONPath.** Recursive descent, slices, negative indexes, filters and regex. Filters run without JavaScript `eval`.
- **Navigation and copy.** The path bar above the tree shows the selected path: click a part to go there, or click the bar to type a path. Next to it are the type and size, and buttons to copy the path (`$.orders[3].customer.name`), the JS path (`data.orders[3].customer.name`), the value or the key. You can also copy by right-clicking a tree row, a search result or a table cell.
- **Keyboard shortcut help.** Press `?` (or the keyboard button in the toolbar, or **Keyboard Shortcuts** in the Command Palette) to see every shortcut.
- **Comments and trailing commas (JSONC).** Files such as `tsconfig.json` or VS Code's `settings.json`, with `//` and `/* */` comments and trailing commas, open, search and edit like any JSON file. Comments stay in the file: an edit changes only its spot, and deleting a member takes only its own comments (the lines directly above it and the rest of its line). Comments are not shown in the tree. Format, Minify and Sort Keys are refused on these files, since they would remove the comments.
- **Error view.** Invalid JSON is explained in plain English (single quotes, keys without quotes, missing comma, a comment not closed and so on). It shows the line and column, the surrounding lines with a caret, and a **Go to error** button that opens the text editor at that spot.
- **Large-file prompt.** When a big `.json` file opens as text, JSON Scope offers to open it in the viewer instead.
- **Status bar.** Shows the node count and file size, for example `412,903 nodes · 24.6 MB`.
- **Native look.** Uses VS Code theme colours and codicons, supports light, dark and high-contrast themes, and works fully from the keyboard.

### Opening files

- `.jsonl`, `.ndjson` and `.jsonlines` open in JSON Scope by default.
- `.json`, `.jsonc`, `.json5` and `.geojson` open as text by default. To use JSON Scope for these, click the editor title button, choose **Open in JSON Scope** in the Explorer context menu, or run the command.
- Run **JSON Scope: Open as Text** to switch back to the text editor at any time.

## Commands

| Command | |
|---|---|
| JSON Scope: Open in JSON Scope | Opens the current or selected file in the viewer |
| JSON Scope: Open File… | Picks a file and opens it in the viewer |
| JSON Scope: Open as Text | Reopens the file in the text editor |
| JSON Scope: Search | Focuses the query bar in search mode |
| JSON Scope: JSONPath Query | Focuses the query bar in JSONPath mode |
| JSON Scope: Show Tree / Show Table | Switches the view |
| JSON Scope: Export Table as CSV | Saves the rows the table shows as a CSV file |
| JSON Scope: Keyboard Shortcuts | Shows every keyboard shortcut (also `?` in the view) |

## Keyboard

| Key | Action |
|---|---|
| `Ctrl+F` / `Cmd+F` | Focus the query bar |
| `Enter` (query bar) | Run the query. Search also runs as you type, except on files over 100 MB. |
| `Esc` (query bar) | Clear the query and return to the tree |
| `Esc` (tree) | Return to the search results (also the **Results** button in the toolbar) |
| `F3` / `Shift+F3` | Go to the next / previous search match in the tree |
| `Ctrl+G` | Go to Path |
| `Enter` / `Esc` (path bar) | Edit the path and go there / cancel |
| `?` | Show the keyboard shortcuts |
| `↑` `↓` | Move the selection |
| `←` `→` | Collapse or go to the parent; expand or go to the first child |
| `Enter` | Expand or collapse the node. In results and the table, reveal the row in the tree. |
| `*` | Expand the whole subtree |
| `Home` `End` `PageUp` `PageDown` | Jump through the list |
| `Ctrl+C` / `Cmd+C` | Copy the selected value |
| `←` `→` on a column edge | Resize a table column |
| `↑` `↓` on the value panel edge | Resize the value panel |
| `Delete` | Delete the selected node (in the table, the row) |
| `F2` (tree) | Rename the selected key |
| `Insert` | Add a property or item to the selected object or array (on a value, to its parent; in the table, a row) |
| `F2` (table) / double-click a cell | Edit the selected cell. `Enter` applies, `Esc` cancels. Values with line breaks open in the value panel. |
| `Ctrl+Enter` / `Esc` (value panel editor) | Apply the edit / cancel |
| `Ctrl+S` / `Cmd+S` | Save the file. In an open editor, apply the edit first. |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo an edit. In a text box, undo / redo the typing. |

## Settings

| Setting | Default | Description |
|---|---|---|
| `jsonScope.defaultView` | `auto` | The first view to show. `auto` picks Table for arrays of objects and Tree otherwise. You can also choose `tree` or `table`. |
| `jsonScope.showStatusBar` | `true` | Show the node count and file size in the status bar. |
| `jsonScope.suggestForLargeFiles` | `true` | Offer to open large `.json` files in JSON Scope. |
| `jsonScope.largeFileMB` | `5` | The size in MB above which JSON Scope is suggested. |

## Size limits

| File size | Support |
|---|---|
| Up to ~100 MB | Everything works. A 20 MB file with about 240,000 nodes opens to an interactive tree in under a second. |
| 100–500 MB | Browsing, search, copy and the table work; search runs when you press Enter. Broad JSONPath queries (such as `$..*`) and Expand all may be slow or run out of memory; Expand all asks for confirmation first. |
| Over 500 MB | Not supported. You get a clear "too large" message with the file size, not a crash. |

Reference machine: a laptop with 16 GB RAM. The whole file is held in memory and parsed in a worker.

## Limitations

- `.jsonl`, `.ndjson` and `.jsonlines` files open in JSON Scope by default. To use the text editor, run **Reopen Editor With…**, or set `workbench.editorAssociations`.
- Format, Minify and Sort Keys need several times the file's size in memory while they run (about 1.3 GB for Format of a 200 MB file), and in place they keep the file as it was for undo: one more copy while it is on the undo stack.
- Sort Keys orders keys by character code, so `"10"` comes before `"9"` in the file (the tree still lists number-like keys first, as JavaScript does). It re-indents the whole file with its first indent, so a file with one record per line comes out fully expanded.
- JSON5 is supported only as far as comments and trailing commas go: single quotes, keys without quotes, hex numbers, `Infinity` and `NaN` show the error view. JSONL lines with comments are invalid lines.
- `F3` / `Shift+F3` go through the listed matches, at most the first 1,000.
- A file whose top level has more than about 1.5 million items or lines cannot be scrolled to the end. Expand all stops after 1,000,000 rows.

## Privacy

No network requests. No telemetry. Your files never leave your machine.

## Coming soon

In the order planned, one release each:

1. Hide, reorder and pin table columns.
2. Column statistics: counts, distinct values, min and max.
3. Decode values on hover: timestamps, Base64 and more.
4. Generate types (TypeScript and others) from JSON.
5. Compare two JSON files.

## License

[MIT](LICENSE). Bundled third-party software and the Codicons font are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
