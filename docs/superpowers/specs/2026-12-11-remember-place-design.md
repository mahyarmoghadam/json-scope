# 0.11 Remember your place — design

Roadmap item 1 ("Remember expanded nodes, the selection and the view between sessions"). The owner picked "start the
plan" after my proposal (remember per file, per workspace; also after closing and reopening): the calls below are mine.

## Why

Opening a file always starts collapsed at the top. People come back to the same large files and dig down to the same
place again each time.

## Goals

- When a file is opened in JSON Scope (VS Code restart restoring the tab, or closing the tab and opening the file
  again), the tree comes back as it was: the same containers expanded, the same node selected (scrolled to), and the
  same view: Tree, or Table on the same list.
- Kept per file (URI) in the workspace's storage (`workspaceState`), so it survives restarts. The 50 most recently
  used files are kept; older ones are forgotten.
- The file may have changed since: places are matched by path, as the reload on a disk change already does. A gone
  container is skipped; a gone selection falls back to its nearest existing parent; a table path that is no longer a
  list of objects falls back to the tree (with the existing "Not a list of objects" note).

## Non-goals

- Search results, the Table's sort, filters and selected row, the value panel: a reopened file starts without them.
- Revert File keeps today's behavior (the view starts over).
- No setting to turn it off, no command to forget a file's place.

## Anti-goals

- A slow open or a stutter while browsing: the place is computed off the UI thread, at most once per 500 ms of
  changes, and a deep-expanded huge tree stores only its first 1,000 expanded containers.
- A place from a file that failed to parse overwriting the good place saved before.

## How

- The webview watches the selection, the view, the table, the row count and the content version; 500 ms after the
  last change it asks the worker for the place; the worker answers with the expanded paths (pre-order, at most 1,000)
  and the selected node's path; the webview adds the view (and table path) and sends it to the extension.
- The extension validates it (webview messages are untrusted) and stores it under the file's URI, most recent last,
  at most 50 files. On the first load of a panel it sends the stored place with the file.
- The worker's load takes the place like a disk-change reload takes its kept place (`restoreExpanded`, `reveal` for
  the selection, capped at the existing row limit). The webview selects the focus row and opens the table if the place
  says Table; a remembered Tree wins over the `defaultView` setting.

## Approaches

- **Per file in `workspaceState` (picked):** survives restart and close/reopen; small code; size bounded by the caps.
- Webview `setState` (VS Code keeps it with the tab): almost no code, but only a restart brings it back; closing the
  tab loses it. Rejected: misses the common case.
- A file per document under `storageUri`: unbounded files to clean up; more code for no gain at these sizes.
