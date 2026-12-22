# 0.14 — Flatten nested objects into table columns

Roadmap item 1. On 2026-12-22 the owner picked option A: a **Flatten** toggle in the toolbar, off by default and
remembered per file.

## What

- **The toggle:** a **Flatten** toggle button (`aria-pressed`) in the toolbar while the table shows. On, each nested
  object becomes columns of its keys at every depth:
  `id | customer.name | customer.address.city | total`.
- **Arrays stay one JSON column** (rows have arrays of different lengths), and so does an empty object `{}`.
- **Column order:** where the parent key was, in the order keys are first seen.
- **Names:**
  - Columns are named with dots, and a key that holds a dot, or is empty, is shown in quotes:
    `meta."a.b"`, `meta.""`.
  - Top-level columns keep their names, so their sort and filters stay valid across the toggle.
- **Mixed rows:** when a key holds an object in some rows and something else in others (often `null`), it gets both
  its own column, which holds the non-object values (and the object as JSON in the other rows), and the nested
  columns.
- **Too wide:**
  - More than 500 columns after flattening shows a warning: "Too many nested keys to flatten (N columns)".
  - The table then stays unflattened, with the toggle off.
- **Remembered:** the toggle is part of the file's remembered place (0.11), so a file opens flattened again. It is
  also kept across disk reloads.
- **Toggling:** keeps the selection and the sort and filters whose columns still exist; the others are dropped.

Every table feature works on a flattened column:
- **Sort, filters:** by the nested value.
- **Cell editing (F2, double-click):** edits the nested value in the file. A row without that nested key says
  "This row has no "customer.name" to edit", as missing keys already do.
- **Copy:** Copy Value and Copy Path copy the nested value, and Copy Path gives `$.orders[3].customer.name`.
- **Add Row:** prefills a nested template, `{"id": null, "customer": {"name": null}}`.
- **Export CSV:** writes the flattened columns, with headers named as shown.

## How

- **Column ids stay strings** (sort, filters, protocol and places already use strings).
  - A flattened column's id is its path inside the row, each segment after a NUL character: `"\0customer\0name"`.
  - A top-level column's id is its key, unchanged.
  - Shortcut: a real top-level key that starts with NUL and holds another NUL would be read as a path. Upgrade to path-typed columns if
    that ever appears in real data.
- **`src/core/table.ts`:**
  - `colPath(col): string[]` and `colLabel(col): string`.
  - `cellOf` follows a path through plain objects.
  - `columnsOf(arr, flat = false)` builds the flattened columns.
  - `rowTemplate(cols): string` builds the Add Row prefill.
- **Worker:**
  - `table` takes `flat?: boolean`, keeps `flat` with the table, and `tableMeta` carries `flat?: true`.
  - `valueAt(path, col)` follows `colPath`.
  - New columns from an edited row are flattened too, also for changes deeper than the row's own keys.
- **View:**
  - `table` holds `flat`; the toolbar toggle re-requests the table with `flat` flipped, keeping what still fits.
  - Places store `flat?: true`.
  - Labels (header, sort tooltip, filter and resize names, notes) use `colLabel`.
- **Host:** the Add Row prefill uses `rowTemplate`, and `isPlace` accepts `flat`.
- **CSV:** the header uses `colLabel`.

## Tests

- **Unit:**
  - `columnsOf` flat: depth, order, arrays, `{}`, mixed rows, keys with dots;
  - `colLabel` and `cellOf` on paths;
  - `rowTemplate`;
  - CSV headers.
- **Worker:**
  - flattened `tableMeta`, rows, sort and filters on a nested column;
  - edit through `value` and `edit` on a flattened cell;
  - new nested columns after an edit;
  - the cap.
- **State:**
  - the toggle sends `flat`, keeps sort and filters that still fit, and drops the rest;
  - the place round-trip.
- **Integration:** the Add Row prefill for flattened columns.

## Not in this release

Flattening arrays, choosing the depth, hiding columns (the next roadmap item).
