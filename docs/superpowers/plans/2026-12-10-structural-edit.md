# 0.6 Structural Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delete a key or item, rename a key, add a property or item — one node at a time, from the tree, table and search results — changing only that spot in the file and only that node in the view, with exact undo/redo.

**Architecture:** The host turns an operation into one text edit at the target (found by a new fast scanner) and an undo record that also carries the worker operation and its inverse. The worker applies the operation to its data and tree in place (no parse but the typed value), and keeps table order, search results and the selection in step. The webview sends one operation at a time and keeps open editors pointed at the right node.

**Tech Stack:** TypeScript, VS Code extension API (`^1.90`), Preact + signals, Web Worker, Vitest (`npm test`, `npm run test:perf`), `@vscode/test-electron` (`npm run test:int`).

**Spec:** `docs/superpowers/specs/2026-12-10-structural-edit-design.md`

## Global Constraints

- Engine `^1.90`; files up to 500 MB; no new dependencies.
- Text: only the touched spot changes; the file's line endings (LF/CRLF) are used; inserted values are one line as typed; empty container in a multi-line file → expanded with the parent's indent plus the file's indent unit (2 spaces if none found).
- Performance: locating a node ≤ **250 ms** for the last item of a 100 MB pretty file; a worker operation ≤ **50 ms** on a 1,000,000-item array expanded in the tree and open as a sorted, filtered table; no operation or its undo/redo parses anything but the typed value.
- Exact copy:
  - menu titles **Delete**, **Rename Key…**, **Add Property…**, **Add Item…**, **Add at Top Level…**, **Add Line…**, **Delete Row**, **Add Row…**;
  - input prompts "Key", "Value (JSON)";
  - `"<key>" already exists in this object.`
  - `This object has "<key>" twice. Edit it as text.`
  - `The new row is hidden by a filter.`
  - `The value you were editing was deleted.`
  - undo labels `Delete $.users[3]`, `Rename $.a to "b"`, `Add $.users[5]`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; release 0.6.0 is tagged locally; never push without the owner's yes.

## Review Focus

1. Deleting the last member of a pretty-printed object/array: no comma is left behind; the file still parses. (Task 2: `every operation leaves valid JSON equal to the expected data`.)
2. A CRLF file: an insert uses CRLF, never a bare LF. (Task 2: `insert keeps CRLF`.)
3. Keys with escapes or unicode written escaped in the file (`"a\"b"`, `"é"`): found, renamed and refused-as-duplicate by their decoded value. (Task 1: `escaped keys match by value`; Task 2: `rename and duplicate checks use decoded keys`.)
4. Undo of deleting an invalid JSONL line: the line comes back as the same invalid line, with its line label. (Task 5: `undo of deleting an invalid JSONL line`.)
5. Deleting a node whose subtree holds the selection, the open table or an open editor: selection goes by the rules, table closes or follows, editor closes with its note. (Task 5 `delete an ancestor of the table`; Task 6 `editor under a removed node closes`.)

---

### Task 1: Fast scanner

**Files:** Create `src/core/scan.ts` · Modify `src/core/edit.ts` (`editAt` uses it; drop `locate` and `nthLine`) · Test `test/core/scan.test.ts`, `test/perf/scan.perf.test.ts`

**Interfaces — Produces:**
```ts
export interface Member { start: number; end: number; keyStart: number; keyEnd: number; valueStart: number } // member text [start,end); key -1 for array items
export interface Span { offset: number; length: number }                          // a value's text
export interface Located extends Span {
  member: Member; index: number;                 // the node as a member of its container, and its position there
  prev: Member | null; next: Member | null;      // neighbours in the same container
  open: number; close: number;                   // the container's '{'/'[' and '}'/']' offsets
  duplicate: boolean;                            // its key appears more than once in that object
}
export function locate(text: string, kind: JsonKind, path: Seg[]): Located | null; // path.length ≥ 1
export interface Container { open: number; close: number; count: number; last: Member | null; keys: Set<string> | null } // keys: objects only
export function container(text: string, kind: JsonKind, path: Seg[]): Container | null; // [] = root
export function nthLine(text: string, n: number): Span | null;                           // n-th non-blank line, without its line break
```
For JSONL, `path[0]` is the line; a member there is the whole line plus its line break.

- [ ] **Step 1: Failing tests** in `test/core/scan.test.ts`:
  - `locate finds values, members and neighbours`: on `{"a": 1, "b": [10, {"c": "x"}], "d": null}`, `locate(t, "json", ["b", 1, "c"])` → `text.slice(offset, offset+length) === '"x"'`. `locate(…, ["b"])` → `index 1`, `prev.keyStart` at `"a"`, `next` at `"d"`, `text[open] === "{"`, `text[close] === "}"`.
  - `strings with brackets and escapes are skipped`: `{"s": "}]\\\"[{", "t": 2}` → `["t"]` gives `"2"`.
  - `escaped keys match by value`: `{"a\"b": 1, "é": 2}` → `["a\"b"]` → `"1"`; `["é"]` → `"2"`.
  - `duplicate keys: the last wins and is flagged`: `{"k": 1, "k": 2}` → `"2"`, `duplicate: true`.
  - `container lists count, last member and keys`: `{"a":1,"b":2}` → `count 2`, `keys {"a","b"}`; `[]` → `count 0, last null`.
  - `jsonl lines`: `'{"a":1}\n\n{"a":2}\n'`: `locate(t, "jsonl", [1, "a"])` → `"2"`; `nthLine(t, 1)` → `{"a":2}`.
  - `missing path → null`, `big numbers`: `{"n": 12345678901234567890}` → `["n"]` → that text.
  Existing `test/core/edit.test.ts` stays green unchanged.
- [ ] **Step 2:** `npx vitest run test/core/scan.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement.** A tight `charCodeAt` loop:
  - Inside the container on the path it reads only member boundaries. It skips non-target values by bracket depth, string-aware.
  - It decodes a key with `JSON.parse` only when the token contains `\`.
  - It returns once the target and its next member (or the container end) are found. The exception is objects, which it scans to the end for `duplicate` and `keys`.
  - `nthLine` uses `indexOf("\n")`.
  - `editAt` keeps its signature and output.
- [ ] **Step 4: Perf test** `test/perf/scan.perf.test.ts` `locate the last item of a 100 MB file`:
  - Generate a pretty `{"users":[…]}` of ≥ 100 MB in memory, in the API shape the 0.5 memory bench used.
  - `locate` with `["users", n-1, "name"]` → ≤ 250 ms (best of 3).
  - Run: `npm run test:perf`. Expected: PASS.
- [ ] **Step 5:** `npx vitest run` all pass → commit `perf: fast scanner for finding values in the file text`.

---

### Task 2: Text edits for delete, rename, insert

**Files:** Create `src/core/structure.ts` · Test `test/core/structure.test.ts`

**Interfaces — Consumes:** Task 1. **Produces:**
```ts
export type Refusal = { refused: string };
export function deleteEdit(text: string, kind: JsonKind, path: Seg[]): { edit: TextEdit; index: number; key?: string; valueText: string } | Refusal | null;
export function renameEdit(text: string, kind: JsonKind, path: Seg[], to: string): TextEdit | Refusal | null;
export function insertEdit(text: string, kind: JsonKind, parent: Seg[], key: string | undefined, json: string): { edit: TextEdit; index: number } | Refusal | null;
```
null = nothing at the path. Refusals use the exact copy from Global Constraints.

- [ ] **Step 1: Failing tests:**
  - `every operation leaves valid JSON equal to the expected data`: a table of cases over a pretty file, a one-line file and `{}`/`[]`, run through `applyEdit`:
    - delete the first, a middle, the last and the only member of an object and of an array;
    - rename;
    - insert into an empty, a one-member and a several-member container.
    For each, `JSON.parse(result)` deep-equals the data with that change. Every line outside the touched span is unchanged (`result.startsWith(text.slice(0, edit.offset))`).
  - `pretty layout`:
    - deleting `"b"` from `'{\n  "a": 1,\n  "b": 2\n}'` → `'{\n  "a": 1\n}'`;
    - inserting `c`=`3` → `'{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}'`;
    - inserting into `'{\n  "x": {}\n}'` at `["x"]` → `'{\n  "x": {\n    "k": 1\n  }\n}'`.
  - `one-line stays one line`: `{"a":1}` insert `b`=`2` → `{"a":1,"b":2}`.
  - `insert keeps CRLF`: a CRLF file gains `\r\n` only.
  - `rename and duplicate checks use decoded keys`:
    - renaming `a` to `é` in `{"a":1,"é":2}` → `{ refused: '"é" already exists in this object.' }`;
    - deleting a key that appears twice → `{ refused: 'This object has "k" twice. Edit it as text.' }`.
  - `rename escapes the new key`: to `a"b` → token `"a\"b"`.
  - `deleteEdit reports index, key and exact valueText`.
  - `jsonl`:
    - delete line 1 of `'{"a":1}\n{"a":2}\n{"a":3}\n'` → `'{"a":1}\n{"a":3}\n'`;
    - insert at the root of a file without a final newline → `'…\n{"a":4}'`;
    - add inside a line stays on that line;
    - rename or insert inside an invalid line → null.
- [ ] **Step 2:** `npx vitest run test/core/structure.test.ts` → FAIL.
- [ ] **Step 3: Implement** with the spec's rules ("Text side").
- [ ] **Step 4:** PASS; `npx vitest run` all pass.
- [ ] **Step 5:** commit `feat: text edits for delete, rename and insert`.

---

### Task 3: Operations on data and paths

**Files:** Create `src/core/ops.ts` · Test `test/core/ops.test.ts`

**Interfaces — Produces:**
```ts
export type TreeOp =
  | { k: "remove"; path: Seg[]; id: number }                                                    // id: the undo record
  | { k: "insert"; parent: Seg[]; index: number; key?: string; json: string; id?: number; line?: number } // id: restore the kept value
  | { k: "rename"; parent: Seg[]; from: string; to: string };
export const opPath: (op: TreeOp) => Seg[];                       // the node it creates, removes or renames (rename: the new path)
export function shiftPath(path: Seg[], op: TreeOp): Seg[] | null; // where `path` is after `op`; null = removed
/** Applies `op` to the data; returns the new root (same object unless the root itself was rebuilt) and the touched value. */
export function applyOp(root: unknown, op: TreeOp, kept: Map<number, unknown>, parse: (json: string) => unknown): { root: unknown; value: unknown };
```

- [ ] **Step 1: Failing tests:**
  - `shiftPath`:
    - remove `["a",1]` → `["a",2,"x"]` becomes `["a",1,"x"]`, `["a",1,"y"]` becomes null, `["a",0]` and `["b",5]` are unchanged;
    - insert at `["a"]` index 1 → `["a",1]` becomes `["a",2]`;
    - rename `a`→`z` → `["a","q"]` becomes `["z","q"]`.
  - `applyOp`:
    - remove from an array splices and puts the value in `kept` under `id`;
    - insert with that `id` restores the same object (`toBe`), and `parse` is not called (spy);
    - insert into an object at `index 0` puts the key first (`Object.keys` order);
    - rename keeps the key's position;
    - the root array of JSONL accepts an invalid line through the given `parse`.
- [ ] **Step 2:** FAIL. **Step 3: Implement** (objects rebuilt in key order only for positional insert and rename). **Step 4:** PASS.
- [ ] **Step 5:** commit `feat: structural operations on data and paths`.

---

### Task 4: Tree, table order and search results follow an operation

**Files:** Modify `src/core/tree.ts`, `src/core/table.ts`, `src/core/search.ts`, `src/core/types.ts` · Test `test/core/tree.test.ts`, `test/core/table.test.ts`, `test/core/search.test.ts`

**Interfaces — Consumes:** Task 3 (`TreeOp`, `shiftPath`). **Produces:**
```ts
// tree.ts (call after applyOp changed the data; parentValue = the container now)
removeNode(path: Seg[]): void;                                 // drops its rows if shown; later array siblings' seg/key −1
insertNode(parent: Seg[], index: number, parentValue: unknown): void; // adds its row if the parent is shown expanded; later siblings +1
renameNode(parent: Seg[], from: string, to: string, parentValue: unknown): void;
// JSONL root (lineKeys): labels of later rows follow; invalid lines' `line` after the change point ±1.
// table.ts
export function compareRows(arr: unknown[], col: string, dir: 1 | -1): (a: number, b: number) => number; // the order tableView sorts by
export function viewRemove(idx: number[], i: number): number[];  // drops i, decrements indexes > i
export function viewInsert(idx: number[], i: number, arr: unknown[], cols: string[], sort, filters): { idx: number[]; at: number }; // +1 for ≥ i, then binary-insert i if it passes filters; at −1 = filtered out
// search.ts: Hit gains `type: ValueType`
export function updateHits(hits: HitList, op: TreeOp | { k: "set"; path: Seg[] }, root: unknown, query: string, opts: { regex?: boolean; limit?: number }): HitList;
// types.ts: Row gains `path: Seg[]`
```

- [ ] **Step 1: Failing tests:**
  - tree: `removeNode then rows match a fresh model`.
    - For delete, insert and rename on expanded data, the result of `rows(0, length)` (keys, depths, types) equals a new `TreeModel` built on the changed data with the same expanded paths (`restoreExpanded`).
    - Also on a collapsed parent (no rows change).
    - Also with `lineKeys` labels.
  - table:
    - `viewRemove`: `[4,2,7]` minus 2 → `[3,6]`.
    - `viewInsert` into a sorted, filtered view equals `tableView` recomputed.
    - `compareRows` gives the same order as `tableView`'s sort.
  - search: `updateHits equals a fresh search`.
    - For remove, insert, rename and set over plain and regex queries, `updateHits(...)` deep-equals `search(newRoot, …)`.
    - Including a renamed key that starts or stops matching.
    - Including a capped list (`limit 2`): `total` right, items the first `limit` in document order.
- [ ] **Step 2:** FAIL. **Step 3: Implement** — `tableView` uses `compareRows` (one comparator). `updateHits` drops or shifts paths with `shiftPath`, re-tests a renamed key, and searches only the new or set subtree with the existing matcher. It merges by document order, comparing paths with the parents' key order.
- [ ] **Step 4:** PASS; `npx vitest run` all pass.
- [ ] **Step 5:** commit `feat: tree, table order and search results follow structural changes`.

---

### Task 5: Worker applies operations

**Files:** Modify `src/shared/protocol.ts`, `src/worker/handler.ts` · Test `test/worker/structure.test.ts`, `test/perf/apply.perf.test.ts`

**Interfaces — Consumes:** Tasks 3–4. **Produces:**
- `ToWorker` `{ t: "apply"; op: TreeOp }`.
- `FromWorker` `changed` gains `tableFocus?: number` (view position of the selected table row) and `hidden?: true` (an added row is filtered out).
- `tableMeta` gains `keep?: true` (columns changed by an edit: the webview keeps sort, filters and selection).
- `results` is posted with the last query's `req` after any change to text-search hits.

- [ ] **Step 1: Failing tests:**
  - `delete selects next, previous, then parent`: on `[1,2,3]` remove `[1]` → `focus` = row of `[1]` (old 3). Remove the last → previous. Remove the only → the parent.
  - `add selects and reveals the new node`: insert into a collapsed object → the parent is expanded and `focus` = the new row.
  - `undo restores without parsing` (parse spy via `vi.mock` as in `reload-memory.test.ts`): remove then insert with the same `id` → parse not called, and the tree equals the original.
  - `undo of deleting an invalid JSONL line`: the line is back as invalid, with its label.
  - `table follows`:
    - remove a row of the open sorted table → the next `tableRows` equals a fresh table, with no re-sort (`tableView` spy not called);
    - insert a row hidden by a filter → `hidden: true`;
    - a rename inside a row adding a new key → `tableMeta` with `keep: true` and the column appended.
  - `delete an ancestor of the table`: `tableMeta` with `columns: []`. Renaming the ancestor keeps the table (its path rewritten).
  - `search hits follow`: after `query` (plain), `apply` posts `results` with the same `req`, equal to a fresh search. A value `edit` does the same.
  - `jsonpath is not updated in place`: no `results` posted.
  - `kept values are dropped on load`.
- [ ] **Step 2:** FAIL. **Step 3: Implement** the `apply` case: `applyOp` → tree method → table (`viewRemove`/`viewInsert`, columns, path via `shiftPath`) → hits (`updateHits` for text modes; the worker stores the last query's mode, text, opts, req and hits) → focus rules (spec "Where the selection goes") → `changed`. The `edit` case also updates the table row's order and the hits (`{k:"set"}`).
- [ ] **Step 4: Perf** `test/perf/apply.perf.test.ts` `delete and add on a 1,000,000-item expanded, sorted, filtered table`: each `apply` ≤ 50 ms. Run `npm run test:perf` → PASS.
- [ ] **Step 5:** `npx vitest run` → commit `feat: worker applies delete, rename and add in place`.

---

### Task 6: Webview — requests, gate, keys, editors, results

**Files:** Modify `src/shared/protocol.ts`, `src/webview/state.ts`, `Tree.tsx`, `Table.tsx`, `Results.tsx` · Test `test/webview/state.test.ts`

**Interfaces — Consumes:** Task 5. **Produces:**
- `OpName = "delete" | "renameKey" | "addProperty" | "addItem" | "addTop" | "deleteRow" | "addRow"`.
- `OpTarget = { path: Seg[]; type: ValueType; key: Seg | null; cols?: string[] }`.
- `FromWebview` `{ t: "op"; op: OpName; target: OpTarget }`.
- `ToWebview`:
  - `{ t: "opRequest"; op: OpName; ctx: OpContext }` (from the context menu);
  - `{ t: "opDone" }` (cancelled or refused);
  - `edited` gains `op?: TreeOp`.
- `OpContext` is what `data-vscode-context` carries: the existing fields plus `path`, `nodeType`, `member` (key is a string), `top` (depth 0), `canDelete`, `rootType`, `v` (`version` when drawn), and for the table `cols`.
- `state.ts`: `requestOp(op: OpName, target: OpTarget, v?: number): void`.

- [ ] **Step 1: Failing tests:**
  - `one operation at a time`: `requestOp` twice → one `op` sent. After the `edited` (op) and the worker's `changed` → the next one is sent. `opDone` also releases.
  - `a stale menu request is ignored`: `opRequest` with `v` ≠ current `version` → nothing sent.
  - `edited with op goes to the worker as apply`.
  - `editor under a removed node closes`: an open `panelEdit` at `["a",1]`, then remove `["a",1]` → closed, with note `The value you were editing was deleted.` Remove `["a",0]` → its path becomes `["a",0]`.
  - `jsonpath results re-run after an op only when shown`: re-runs if the view is results. Otherwise they re-run when results are next shown.
  - `table focus and hidden note`: `changed` with `tableFocus 7` → `tableSel` 7; with `hidden` → note `The new row is hidden by a filter.`
- [ ] **Step 2:** FAIL. **Step 3: Implement**:
  - the context fields on rows, hits and table rows (the worker fills `Row.path`; hits carry `type`);
  - keys in Tree and Results: `Delete`, `F2` (tree), `Insert`. Insert on a leaf adds to its parent;
  - Table: `Delete` deletes the row, `Insert` adds a row;
  - ignore keys while typing in an input;
  - Results keep the selection on updates (`rerun.keepSelection`).
- [ ] **Step 4:** PASS; `npx tsc --noEmit && npx vitest run && npm run build`.
- [ ] **Step 5:** commit `feat: webview requests structural edits one at a time`.

---

### Task 7: Host — commands, menus, input boxes, undo records

**Files:** Modify `package.json`, `src/extension/extension.ts`, `src/extension/provider.ts`, `src/extension/document.ts`, `src/core/document.ts` · Test `test/integration/suite/index.ts`

**Interfaces — Consumes:** Tasks 2, 6. **Produces:**
- Commands `jsonScope.delete`, `jsonScope.renameKey`, `jsonScope.addProperty`, `jsonScope.addItem`, `jsonScope.addTop`, `jsonScope.deleteRow`, `jsonScope.addRow`:
  - hidden from the palette;
  - in `webview/context`, group `edit@1..`, with `when` on the context keys from Task 6;
  - each posts `opRequest` with its context to the active panel.
- `export const opPrompt = { key(value?: string): Thenable<string|undefined>, value(prefill: string): Thenable<string|undefined> }`:
  - replaceable in tests;
  - `value` validates with `jsonError`;
  - `key` for rename is prefilled with the key selected.
- `JsonScopeDocument.generation: number`, bumped in `forget()`.
- `EditRecord` gains `gen: number; op?: TreeOp; inverse?: TreeOp; label?: string`.
- `provider.structural(doc, op: OpName, target: OpTarget): Promise<void>` (exposed for tests like `edit`).

- [ ] **Step 1: Failing integration tests:**
  - `delete, undo, redo`:
    - delete `["s"]` → the text has no `"s"`, dirty;
    - `undo` → the exact original text;
    - `redo` → deleted again.
    Also via `structural(doc, "delete", …)`.
  - `rename prompts with the key, refuses an existing key`:
    - the stub records the prefill `s`;
    - renaming to an existing key shows the warning and leaves the text unchanged.
  - `add property and add item`: the stub answers `"k"` then `{"x":1}`. The text gains the member, and Ctrl+S writes it.
  - `cancel changes nothing`: the stub returns undefined → the text is unchanged and the webview gets `opDone`.
  - `undo across a reload is refused`: delete, then change the file on disk and choose Reload, then `undo` → the text equals the disk text, with no paste.
  - `value-edit undo across a reload is refused too`.
  - `jsonl delete line`.
  - `menu wiring`: every new command exists, and `package.json` `webview/context` lists each one with a `when`.
- [ ] **Step 2:** `npm run test:int` → new tests FAIL; the 31 existing tests pass.
- [ ] **Step 3: Implement.**
  - `structural` runs in `enqueue`:
    1. `ensureText`;
    2. prompts (outside the queue, before enqueueing, so a dialog never blocks edits);
    3. `deleteEdit`/`renameEdit`/`insertEdit`; a refusal becomes `showWarningMessage` plus `opDone`;
    4. `applyRecord`, `changes++`;
    5. fire `changed` with the label;
    6. post `edited` with `op`.
  - Undo/redo use the same queue and `step`; `step` refuses when `r.gen !== doc.generation`.
  - Add Row prefill: an object of `cols` set to `null`, written `{"a": null, "b": null}`.
  - Add Item and Add Property prefill: `null`.
- [ ] **Step 4:** `npx tsc --noEmit && npx vitest run && npm run test:int` → all pass; `VSCODE_TEST_VERSION=1.90.0 npm run test:int` → all pass.
- [ ] **Step 5:** commit `feat: delete, rename and add from menus and keys, with exact undo`.

---

### Task 8: Docs and release 0.6.0 (after the final review)

**Files:** `README.md`, `CHANGELOG.md`, `package.json`, `package-lock.json`

- [ ] **Step 1: README:**
  - Editing gains delete, rename and add: the menu entries, the keys, and that adds go at the end.
  - Keyboard gains `Delete`, `F2`, `Insert`.
  - Limitations drops "Search results are not refreshed after an edit. Search again."
  - Coming soon drops "Delete keys and items, rename keys, add properties and items."
  - Commit `docs: README for structural editing`.
- [ ] **Step 2:** After the review fixes:
  - write the CHANGELOG entry `## 0.6.0 — <date>`, user-facing;
  - run `npm version 0.6.0 --no-git-tag-version`;
  - the full suite passes;
  - commit `chore: release 0.6.0`;
  - `git tag v0.6.0`.
  - Do not push: ask the owner.

## Deferred after the final review

Known limits, kept documented rather than fixed in 0.6 (owner's call):

- **Stale undo after a same-tick outside write.** Undo/redo is refused once the text was read again from disk and may
  differ. Auto-reload always refuses (the file is known to have changed). Revert File of a tab without unsaved edits
  keeps the undo stack usable only if the file's mtime *and* length are unchanged. An outside write in the same mtime
  tick that keeps the exact length, followed by Revert File, is not detected. Closing it fully needs a content hash
  (about a second per Revert on a 500 MB file).
- **Scanner under object ancestors** scans to the end of each object on the path (duplicate-key check): about
  170–340 ms per operation at 100 MB, an estimated 0.9–1.7 s at 500 MB, in the extension host.
- **Undo of a deleted subtree with a search open** searches the restored values again: about 280 ms for 1,000,000 rows.
- A scalar added to a table of objects shows as a blank row (no `value` column is added).
- JSONL: deleting the last line of a file without a final line break leaves a line break at the end.
- An emptied container keeps its expanded state.
- Older than 0.6: JSONL row labels mix ordinals and file line numbers when blank lines are present; the first edit
  reads the file from disk, which may be newer than what the view loaded.
