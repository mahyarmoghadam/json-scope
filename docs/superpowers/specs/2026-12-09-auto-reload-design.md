# JSON Scope 0.5 — Auto-reload, keeping your place

Date: 2026-12-09 · Status: draft for approval · Release: 0.5.0

## 1. Intent

The owner opens API responses that get **regenerated now and then** while the JSON Scope tab is open. Today the view
keeps showing what was on disk when the tab opened (README Limitations: "Close and reopen it"). 0.5 makes the view
follow the file: when it changes on disk, the view updates **and keeps your place** — what was expanded, what was
selected, where you had scrolled, the table's sort and filters, and an active search.

It also closes the 0.4 gap: an outside change while you have unsaved edits is now noticed when it happens, not only
at Save.

Not a `tail -f` for growing logs: a change is a full re-read and re-parse (owner: "API responses regenerated
sometimes").

## 2. Goals, non-goals, anti-goals

**Goals**
- No unsaved edits: when the file changes on disk, the view reloads by itself, about 300 ms after the last change
  event (a file written in several bursts reloads once).
- After a reload the user sees the same place (approach B, chosen by the owner):
  - every node that was expanded and still exists is expanded again;
  - the selected node is selected again (if it no longer exists, its nearest existing ancestor);
  - the tree/table/results list keeps its scroll position;
  - the Table view stays on the same array with its sort, filters and column widths (columns are re-read);
  - an active search or JSONPath query runs again on the new content;
  - the value panel shows the selected value from the new content.
- Unsaved edits + an outside change: the edits are kept and the user is told —
  **"<file> changed on disk."** with **Reload** (drops the unsaved edits, then reloads keeping the place) and
  **Keep Mine** (nothing changes; 0.4's check still asks before Save overwrites the newer file).
- JSON Scope's own Save never causes a reload or a prompt.

**Non-goals**
- Following a growing file incrementally (append-only parsing, auto-scroll to the end).
- A setting to turn auto-reload off (VS Code's text editor has none either). *Can be added later if asked.*
- Keeping undo history across a reload: VS Code's undo stack keeps the old edits; undoing one after a reload is
  refused with the existing warning ("that part of the file has changed") unless the text there is unchanged.
- Watching remote/virtual file systems beyond what `vscode.workspace.createFileSystemWatcher` supports.

**Anti-goals** (a failure even if it works)
- Unsaved edits are dropped without the user choosing **Reload**.
- A reload collapses the tree or jumps to the top when the selected node still exists.
- The user's own Save triggers a reload or a prompt.
- A reload freezes the UI (parsing stays in the worker, as today).

## 3. Constraints

- Engine `^1.90`; files up to 500 MB (a reload of a large file takes as long as opening it; that is accepted for
  occasional regeneration).
- Builds on 0.4: `JsonScopeDocument` (`text`, `mtime`, `forget()`), `provider.load(panel, doc)`, the per-document
  change queue, `confirmOverwrite`, `revertCustomDocument`.
- Restoring expanded nodes is capped at the existing `MAX_ROWS` (1,000,000 rows), as Expand all is.
- Webview messages stay validated in the host; the worker message gains fields only.

## 4. Approaches

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | Keep only the selection (reveal it after reload) and the current view | ~1–2 days; every other expanded branch collapses on each regeneration | not picked |
| **B** | **Keep the whole view: expanded nodes by path, selection, scroll, table state, re-run search** | ~3–4 days; feels like the data changed in place | **picked by the owner** |
| C | Incremental (`tail -f`) reload of appended lines | Only helps growing JSONL logs, not regenerated API responses | ruled out by the use case |

## 5. Design

### 5.1 Noticing a change (extension host)

- Per open document, a watcher on exactly that file:
  `vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(<folder of uri>, <file name>))`, created in
  `resolveCustomEditor`, disposed with the panel. `onDidChange` and `onDidCreate` schedule a check, debounced
  **300 ms**; `onDidDelete` is ignored (a regenerating tool may delete then recreate; the create fires the check).
  *Builder to verify* that this watcher fires for a file **outside** the open workspace on VS Code 1.90 and stable
  (the owner's API responses are often saved outside it). *(Design call)* If it does not, use Node's `fs.watch` on
  the file's folder for `file:` URIs as the fallback (the extension runs in the Node extension host). Polling is not
  wanted.
- The document remembers the file's mtime when it last loaded or saved it: new field
  `JsonScopeDocument.diskMtime` (set in `load` and after every save; `mtime` from 0.4 keeps its meaning: when `text`
  was read). The check `stat`s the file: unchanged `mtime` → nothing (this is how our own Save is ignored).
- Changed and the tab **not dirty** → reload keeping the place (5.2). The document's `text`, if loaded, is stale:
  `forget()` first.
- Changed and the tab **dirty** → non-modal `showWarningMessage("<file name> changed on disk.", "Reload", "Keep Mine")`
  (replaceable `changedPrompt.ask`, like 0.4's `unsavedPrompt`, for the tests). The same `mtime` is asked about once.
  - **Reload** → drop the unsaved edits through VS Code so the tab becomes clean (e.g. the revert command for that
    URI; *builder to verify* `workbench.action.files.revert` accepts a URI, otherwise focus the tab first), and that
    revert reloads **keeping the place** (a flag on the document read by `revertCustomDocument`). A plain
    **Revert File** by the user still starts over, as in 0.4.
  - **Keep Mine** / dismissed → nothing.
  - *(Design call)* **Catching up later:** if the tab becomes clean again without Reload (e.g. the user undoes back to
    the save point), the view must not stay older than the file. When the document's tab turns from dirty to clean
    (`vscode.window.tabGroups.onDidChangeTabs`), run the check again; the "asked once per mtime" rule only applies
    while the tab is dirty.

### 5.2 Reloading and keeping the place

Host → webview: the existing `{ t: "file", … }` message gains `keep?: true`.

Webview (`state.ts` `onHost`):
- `keep` set: **do not** reset the view (unlike the first load and Revert). Clear `error` (the file may now parse) and
  send the worker `{ t: "load", bytes, kind, keep: { selected: <selected tree index> } }`.
- On `loaded` after a keep-load: select `focus` from the worker, clear the row cache, `version++` (the value panel
  and table re-request their data), re-request the table meta for the current table path (sort and filters are
  webview signals and stay; the Table component keeps its key, so widths stay), and re-run the last query if results
  are shown (store the last query text and mode in `state.ts` when `runQuery` runs).
- Scroll: the tree/table/list elements are not remounted by a reload, so their `scrollTop` stays; `useViewport`
  only scrolls if the restored selection is outside the visible rows.

Worker (`handler.ts` `load`):
- With `keep`, before replacing the tree: collect the paths of all expanded entries (pre-order, so parents come
  first) and the path of `keep.selected`, from the old `TreeModel`.
- After parsing the new content: a new `TreeModel`, then **one** pass that re-expands every node whose path is in that
  set — a new `TreeModel.restoreExpanded(paths: Set<string>, limit: number): boolean` (keys: `JSON.stringify(path)`),
  iterative pre-order like `descendants`, only descending into nodes in the set, stopping at `MAX_ROWS` (returns
  true when capped → the usual "Expanded the first … rows only." warning).
- Selection: `tree.reveal(selectedPath, false)`; if not found, try its ancestors from the deepest; post `loaded`
  with `focus: <index>` (new optional field).
- A parse error after a keep-load shows the error view as today; the next successful reload has nothing to keep from
  and opens fresh.

### 5.2a Selected rows in the table and results *(design call)*

The table and the results list keep their **selected row number and column** (clamped to the new row count), not
the element: for a regenerated response the rows are usually in the same order, and following an element through a
new sort/filter would need a new worker request. Today's `tableMeta` handler resets `tableSel` (and sort and
filters) — on a keep-reload it must leave `tableSel`, `tableCol`, `tableSort` and `tableFilters` alone, or the table
jumps to the top. The same for `resultSel` when the query re-runs: keep the number, clamped (the "new results start
at the top" rule in `Results.tsx` applies to a *new* query, not a re-run).

### 5.2b An editor open during a reload *(design call)*

Text typed in the value panel or a cell editor and not yet applied does not make the tab dirty, so the host cannot
see it. On a keep-reload the editor **stays open with its text** (as with undo in 0.4) and the webview shows the note
**"The file changed on disk while you were editing. Applying puts your value into the new content."** Applying then
works as usual on the new content (or fails with "That value is no longer in the file…" if the path is gone).
A user Revert still closes the editor, as in 0.4.

### 5.3 What does not change

First open, Revert File (by the user), Save, Save As, backup — all as in 0.4.

## 6. Tests

- Core: `restoreExpanded` re-expands the paths that exist, skips missing ones, respects the limit.
- Worker: load with `keep` restores expanded nodes and selection; selection falls back to the nearest ancestor; a
  removed branch stays closed.
- Integration (temp files, as in 0.4):
  - not dirty + file rewritten outside → the document reloads (stats change), tab stays clean;
  - own Save → no reload (a test-only load counter on the provider stays the same);
  - dirty + file rewritten → prompt; **Keep Mine** → edits kept, still dirty; **Reload** → clean, content from disk;
  - two writes within 300 ms → one reload.
- Webview: a `file` message with `keep` leaves `view`, `table`, `tableSort`, `tableFilters`, `tableSel`, `tableCol`,
  `resultSel`, `hits` and an open `panelEdit` alone (and shows the 5.2b note when an editor is open); without it they
  reset (Revert). A `tableMeta` after a keep-load keeps `tableSel`/sort/filters.
- Integration: after Keep Mine, undoing back to the save point (tab clean) reloads from disk.
- Manual: expand a few branches, select a node, regenerate the file → same place; with the Table view and filters;
  with a search open.

## 7. Release

Its own release 0.5.0: CHANGELOG summary, `chore: release 0.5.0`, tag `v0.5.0`, pushed only after the owner says yes.
README: Limitations drops "The view does not refresh when the file changes on disk"; Coming soon drops "Reload from
disk, with a file watcher".

## 8. Left to the builder

File layout; the debounce helper (one `setTimeout` per document is enough); how the keep flag reaches
`revertCustomDocument`; exact wording of the README lines.
