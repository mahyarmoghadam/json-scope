# 0.13 — Export a table as CSV

Roadmap item 1. The owner picked option A on 2026-12-21: export what the table shows.

## What

- **Which rows:** the rows the table shows, in its current sort, with its filters applied. The columns come in table
  order.
- **How it starts:** an **Export CSV…** button in the toolbar while the table shows (not inside the grid: a button
  there would confuse screen readers), or **JSON Scope: Export Table as CSV** in the
  Command Palette.
- **Where it goes:** a Save As dialog suggests `<file>-<array>.csv` (for example `orders-orders.csv`, or
  `events-table.csv` when the array is the root) next to the file.
- **When it ends:** a notification says "Exported 120 rows to orders-orders.csv." with an **Open** button. A failure
  shows an error naming the reason. Cancelling the dialog does nothing.

## Format

- RFC 4180: comma-separated, CRLF line endings, and a header row of the column names. A field containing a comma, a
  quote, CR or LF is quoted, with its quotes doubled.
- UTF-8 with a BOM, so Excel shows non-ASCII text correctly.
- **Values are full, never cut** (the screen's 1,000-character limit does not apply):
  - strings are written as they are;
  - numbers and booleans as JSON writes them;
  - big numbers keep their exact digits;
  - objects and arrays as compact JSON text (`JSON.stringify`, big numbers inside kept exact);
  - `null` as `null`, as the table shows it;
  - a missing key as an empty field;
  - an empty string as `""`, so it differs from a missing key, and a one-column row is never a blank line, which CSV
    readers skip.
- **Spreadsheet formulas (my call, OWASP CSV injection):** a string cell that starts with `=`, `+`, `-`, `@`, tab or
  CR gets a leading `'`, so Excel shows it as text rather than running it. Numbers are unaffected. Cost: those
  strings carry the extra `'` into other tools.

## How

- **`src/core/csv.ts`:**
  - `csvField(v)` turns one cell value into a CSV field;
  - `toCsv(arr, cols, idx)` writes the header and the rows `idx` (the table's view indexes) to a `Uint8Array` with
    the BOM, encoding the text in pieces of about 8 million characters (far below the string limit, however few
    rows that is).
- **Worker:** `{ t: "exportCsv", sort, filters }`.
  - It computes the rows with the same `tableView` and the same key as `tableRows`, so it uses the view's cached
    indexes when the table already shows that sort and those filters.
  - It posts `{ t: "csv", bytes, rows }`, transferring the buffer rather than copying it.
  - It runs off the UI thread, so the view never freezes.
  - It always answers. When there is no table (for example between a disk reload and the table coming back) or the
    CSV cannot be built, it posts `{ t: "csvError", message }` and the view shows that message.
- **Webview:**
  - `exportCsv()` sends the table's current `tableSort` and `tableFilters` and shows "Preparing CSV…".
  - One export at a time: while one runs, another click or command does nothing.
  - On `csv`, it sends `{ t: "exportCsv", bytes, rows, path }` to the host. `path` is the table the export was
    asked for, even if another table shows by then.
  - The host's `exportCsv` command sends `{ t: "command", name: "exportCsv" }`. Outside the table, it shows
    "Show a table to export it as CSV."
- **Host:**
  - It validates the message: `bytes` is a Uint8Array, `rows` a non-negative integer and `path` a path.
  - Then it shows `csvPrompt.saveAs` (replaceable in tests), runs `workspace.fs.writeFile`, and shows the
    notification.

## Memory

The worker already holds the parsed file. While exporting it adds:
- the encoded chunks, then one buffer of the CSV size, which is transferred, not copied, to the webview;
- one copy for VS Code's message to the host.

The rows are not built as one big JavaScript string.

## Tests

- **Unit (`csv.test.ts`):**
  - quoting of commas, quotes, CR/LF, and the header;
  - nested objects and arrays;
  - Unicode, and the BOM;
  - `null`, missing keys and big numbers;
  - the formula prefix;
  - long values not cut;
  - column order;
  - sorted and filtered rows through `tableView`.
- **Worker:** `exportCsv` gives the same rows, in the same order, as `tableRows` for the same sort and filters.
- **State:** the export sends the current sort and filters; outside a table it shows the note.
- **Integration:** the command in a table view writes the file through a stubbed `csvPrompt`.

## Not in this release

- Choosing a delimiter or the encoding.
- Exporting every row while filters are on: clear the filters first.
- Hidden or reordered columns, which wait for roadmap item 3.
