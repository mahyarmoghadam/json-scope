# Changelog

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
