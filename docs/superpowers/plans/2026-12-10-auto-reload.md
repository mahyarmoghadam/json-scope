# 0.5 Auto-reload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an open file changes on disk, JSON Scope reloads it and keeps the user's place (expanded nodes, selection, scroll, table state, search); with unsaved edits it asks Reload / Keep Mine.

**Architecture:** The host watches each open file and, ~300 ms after the last change, re-reads it and sends the webview a `file` message flagged `keep`. The webview then skips its reset and asks the worker for a keep-load: the worker records the old tree's expanded paths and selected path, parses the new content, and restores them in one pass. Table, results and value panel re-request their data without resetting their selection.

**Tech Stack:** TypeScript, VS Code extension API (`^1.90`), Preact + signals, Web Worker, Vitest, `@vscode/test-electron`.

**Spec:** `docs/superpowers/specs/2026-12-09-auto-reload-design.md`

## Global Constraints

- Engine `^1.90`; files up to 500 MB; parsing stays in the worker.
- Debounce: **300 ms** after the last watcher event (`RELOAD_DELAY_MS = 300`).
- Restoring expanded nodes is capped at `MAX_ROWS` (1,000,000), with the existing warning "Expanded the first 1,000,000 rows only."
- Exact copy: prompt **"<file name> changed on disk."** with buttons **"Reload"**, **"Keep Mine"**; editor note **"The file changed on disk while you were editing. Applying puts your value into the new content."**
- JSON Scope's own Save never reloads or prompts. A user Revert File still starts over (0.4 behaviour).
- No polling. If the VS Code watcher does not fire for files outside the workspace, fall back to Node `fs.watch` on the file's folder for `file:` URIs.
- Release 0.5.0 only after the final review; never push without the owner's yes.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. The file is briefly invalid mid-write (a tool writes in two steps): the error view shows, and the next change reloads normally. (Task 4 test `invalid then valid`.)
2. A regenerating tool deletes the file and writes it again: the view reloads once it is back. (Task 4 test `delete then recreate`.)
3. Two writes in quick succession: one reload, showing the second content. (Task 4 test `two quick writes`.)
4. The selected node no longer exists in the new content: its nearest surviving ancestor is selected. (Task 2 test `selection falls back`.)
5. The user's own Save: no reload, no prompt. (Task 4 test `own save`.)

---

### Task 1: `TreeModel` — collect and restore expanded paths

**Files:** Modify `src/core/tree.ts` · Test `test/core/tree.test.ts`

**Interfaces — Produces:**
```ts
expandedPaths(): Seg[][]                                   // pre-order: parents before children
restoreExpanded(paths: Set<string>, limit: number): boolean // keys = JSON.stringify(path); true = stopped at limit
```

- [ ] **Step 1: Failing tests** `restoreExpanded re-expands existing paths`: build a model on `{a:{b:{c:1}},x:[1,{y:2}]}`, expand `a`, `a.b`, `x`, `x[1]`; `paths = new Set(m.expandedPaths().map(p => JSON.stringify(p)))`; on a **new** model of `{a:{b:{c:9}},x:[1]}` `restoreExpanded(paths, 1e6)` → `false`, and `expandedPaths()` equals `[["a"],["a","b"],["x"]]` (`x[1]` is gone). `restoreExpanded respects the limit`: same, limit 2 → returns `true`, `length <= 2 + top-level rows`.
- [ ] **Step 2:** `npx vitest run test/core/tree.test.ts` → FAIL (`restoreExpanded is not a function`).
- [ ] **Step 3: Implement.** `restoreExpanded` rebuilds `entries` in one iterative pre-order walk (like `descendants`), descending only into containers whose path key is in the set; it must not call `reveal` per path (quadratic on large trees).
- [ ] **Step 4:** same command → PASS; `npx vitest run` → all pass.
- [ ] **Step 5:** commit `feat: tree remembers and restores expanded nodes`.

---

### Task 2: Worker keep-load

**Files:** Modify `src/shared/protocol.ts`, `src/worker/handler.ts:42-56` · Test `test/worker/handler.test.ts`

**Interfaces — Consumes:** Task 1. **Produces:**
`ToWorker` `{ t: "load"; bytes: ArrayBuffer; kind: JsonKind; keep?: { selected: number } }`;
`FromWorker` `{ t: "loaded"; stats; total; tabularRoot; focus?: number }`.

- [ ] **Step 1: Failing tests:**
  - `keep-load restores expanded nodes and selection`: load `doc`, toggle `team` and `team.users` open, select the row of `team.users[1]`; `send({ t: "load", bytes: enc(<doc with users[1].name changed>), kind: "json", keep: { selected: <that index> } })` → `loaded` has `focus` = index of `["team","users",1]` and the same `total` as before.
  - `selection falls back to the nearest ancestor`: same, but the new content has only one user → `focus` = index of `["team","users"]`.
  - `a load without keep starts fresh`: no `focus`, tree collapsed (existing behaviour).
- [ ] **Step 2:** `npx vitest run test/worker/handler.test.ts` → FAIL.
- [ ] **Step 3: Implement.** With `keep` and an old tree: take `expandedPaths()` and `pathOf(keep.selected)` (if in range) before parsing; after a successful parse, `restoreExpanded` (warn as Expand all does when capped), then `reveal(path, false)` for the selected path, then for each shorter prefix until found.
- [ ] **Step 4:** PASS; full `npx vitest run` passes.
- [ ] **Step 5:** commit `feat: worker reloads keeping expanded nodes and selection`.

---

### Task 3: Webview keeps its place on a keep-reload

**Files:** Modify `src/shared/protocol.ts` (`ToWebview` file: `keep?: true`), `src/webview/state.ts`, `src/webview/Results.tsx` · Test `test/webview/state.test.ts`

**Interfaces — Consumes:** Task 2. **Produces (state.ts):** `onHost` handles `keep`; `rerunQuery(): void` (re-sends the last query from `runQuery` without changing `view`; no-op when no results are shown); `export const rerun = { keepSelection: false }` read by `Results.tsx`.

- [ ] **Step 1: Failing tests** in `test/webview/state.test.ts` (worker is not attached in tests; assert on signals and `sent`):
  - `a keep-reload leaves the view alone`: set `view="table"`, `table`, `tableSort`, `tableFilters`, `tableSel=5`, `tableCol="b"`, `hits`, `resultSel=3`, an open `panelEdit`, `stats`; `onHost({ t: "file", bytes: new Uint8Array(), kind: "json", defaultView: "auto", keep: true })` → all unchanged, `error.value === null`, `note.value` is the exact editor note.
  - `a reload without keep resets (Revert)`: same setup without `keep` → `view === "tree"`, `table === null`, `hits === null`, `panelEdit === null`.
  - `tableMeta after a keep-reload keeps the table state`: after the keep-reload, `onWorker`-equivalent: call the exported test hook `onWorkerMessage({ t: "tableMeta", path, columns, count })` → `tableSel`, `tableCol`, `tableSort`, `tableFilters` unchanged; columns/count updated.
  (Export `onWorker` as `onWorkerMessage` for tests if it is not exported.)
- [ ] **Step 2:** `npx vitest run test/webview/state.test.ts` → FAIL.
- [ ] **Step 3: Implement.** On `file` with `keep` and an existing load: clear `error`; set a module flag so the next `loaded` (a) selects `m.focus`, clears `rowCache`, `version++`, (b) does **not** apply `defaultView`, (c) re-requests `{ t: "table", path }` for the current table with a `keepTable` flag that makes `tableMeta` update only columns, count and cache, (d) calls `rerunQuery()` with `rerun.keepSelection = true`; show the editor note when `panelEdit` is open; send the worker `keep: { selected: selected.peek() }`. In `Results.tsx`, a new list with `rerun.keepSelection` clamps `resultSel` instead of resetting it and keeps `scrollTop`, then clears the flag.
- [ ] **Step 4:** PASS; `npx tsc --noEmit && npx vitest run && npm run build` pass.
- [ ] **Step 5:** commit `feat: webview keeps its place when the file reloads`.

---

### Task 4: Host — watch, reload, conflict prompt, catch-up

**Files:** Modify `src/extension/document.ts`, `src/extension/provider.ts` · Test `test/integration/suite/index.ts`

**Interfaces — Consumes:** Task 3 (`file` with `keep`). **Produces:**
- `JsonScopeDocument`: `diskMtime: number` (mtime when last loaded or saved), `keepPlace: boolean` (next revert reloads keeping the place), `loads: number` (test counter, incremented per `load`).
- `provider.ts`: `export const changedPrompt = { ask(name: string): Thenable<string | undefined> }` (exposed as `provider.changedPrompt`, like `unsavedPrompt`); `load(panel, doc, keep = false)` sets `doc.diskMtime`; `RELOAD_DELAY_MS = 300`.

- [ ] **Step 1: Failing integration tests** (temp files, which are outside the test workspace — this also checks the watcher there):
  - `outside change reloads, tab stays clean`: open, record `doc.loads`; rewrite the file with one extra item → `waitFor(doc.loads` increased) and `provider.stats` nodes increased; not dirty.
  - `own save`: edit, `workspace.save`, wait 1 s → `doc.loads` unchanged, no prompt (`changedPrompt.ask` stub records calls → none).
  - `two quick writes`: two rewrites 50 ms apart → after 1.5 s, `doc.loads` increased by exactly 1 and stats match the second content.
  - `invalid then valid`: write `{"broken":`, wait for a load; write valid JSON → another load and stats nodes > 0.
  - `delete then recreate`: delete the file, write it again → a load happens.
  - `dirty + change, Keep Mine`: edit (dirty); stub `ask` → `"Keep Mine"`; rewrite → `ask` called once with the file name; still dirty; `doc.text` still has the edit.
  - `dirty + change, Reload`: stub → `"Reload"`; rewrite → tab clean, `doc.text === null`, reload happened.
  - `catch-up after Keep Mine`: Keep Mine as above, then `undo` until clean → a load happens.
- [ ] **Step 2:** `npm run test:int` → the new tests FAIL, the 18 existing ones pass.
- [ ] **Step 3: Implement.** Watcher per panel (dispose with it): `createFileSystemWatcher(new RelativePattern(Uri.joinPath(uri, ".."), basename))`, `onDidChange` + `onDidCreate` → per-document debounce → check: `stat` (missing file → ignore); `mtime === doc.diskMtime` → ignore; not dirty → `doc.forget()`, `load(panel, doc, true)`; dirty → once per mtime, `changedPrompt.ask(basename)`; "Reload" → `doc.keepPlace = true`, run the revert command for `doc.uri` (`revertCustomDocument` passes `keep = doc.keepPlace` to `load` and clears it; if the command does not accept a URI, reveal the tab first). `saveCustomDocument` updates `doc.diskMtime`. Catch-up: `tabGroups.onDidChangeTabs` — a changed tab for this URI that is no longer dirty → run the check without the once-per-mtime rule. Run the check through the per-document change queue so it never interleaves with an edit or undo. If the outside-workspace tests show the watcher does not fire, add the `fs.watch` fallback (Global Constraints) and say so in the commit message.
- [ ] **Step 4:** `npx tsc --noEmit && npx vitest run && npm run test:int` → all pass; then `VSCODE_TEST_VERSION=1.90.0 npm run test:int` → all pass.
- [ ] **Step 5:** commit `feat: reload when the file changes on disk; ask when there are unsaved edits`.

---

### Task 5: Docs and release 0.5.0 (after the final review)

**Files:** `README.md`, `CHANGELOG.md`, `package.json`, `package-lock.json`

- [ ] **Step 1:** README: Features gains an **Auto-reload** bullet (keeps your place; asks Reload / Keep Mine with unsaved edits); Limitations drops "The view does not refresh when the file changes on disk. Close and reopen it."; Coming soon drops "Reload from disk, with a file watcher."; commit `docs: README for auto-reload`.
- [ ] **Step 2:** After the final review's fixes: CHANGELOG `## 0.5.0 — 2026-12-10` user-facing summary; `npm version 0.5.0 --no-git-tag-version`; `npx tsc --noEmit && npx vitest run && npm run build && npm run test:int` pass; commit `chore: release 0.5.0`; `git tag v0.5.0`. Do not push: ask the owner.

---

## Deferred after the final review (documented, not fixed in 0.5)

- **Reload memory:** the worker keeps the old content and tree while it parses the new content, so a reload needs about twice the memory of opening. Measured on generated API-style JSON: 100 MB opens with ~234 MB of heap, reloads with ~436 MB; 480 MB opens within a 1.3 GB heap but runs out of memory reloading in it (needs up to 2.4 GB). Releasing the old tree before parsing (`root`, `tree`, `table`, `view` set to null before `parseDocument`) brings the reload back to the open figure (measured). Revert File in 0.4 had the same peak.
- File names with glob characters (`[ ] { } * ?`) are not watched.
- A file first opened invalid, then fixed on disk, does not apply the default view (Table for tabular data).
- A keep-reload does not reset the Expand-all confirm bar; kept filters or sort on a column that no longer exists stay.
- A reload during a still-running new search can keep the old result selection.

Verified on Windows (integration test, real exclusive lock): a reload that hits a file locked mid-write keeps the view, and the view reloads with the final content once the lock is released.
