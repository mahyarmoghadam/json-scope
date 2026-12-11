# Remember Your Place Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A file opened again in JSON Scope comes back with the same nodes expanded, the same node selected and the same view.

**Architecture:** Pure store and validation in `src/core/places.ts`; worker computes and restores the place; webview saves it
(debounced) and restores view/selection; host keeps it in `workspaceState` and sends it with the first load.

**Tech Stack:** TypeScript, VS Code API, Preact signals, vitest.

**Spec:** docs/superpowers/specs/2026-12-11-remember-place-design.md

## Global Constraints

- At most 50 files and 1,000 expanded paths per file; save 500 ms after the last change.
- Revert File and the disk-change reload keep today's behavior.

## Review Focus

1. A file that now fails to parse, or is too large: the saved place must not be overwritten.
2. The file changed since: gone containers, gone selection (nearest parent), table path no longer a list.
3. A remembered Tree on a tabular file with `defaultView` auto (Tree wins); a remembered Table.
4. JSONL files and keys like `"1"` vs index 1 (paths survive the JSON round trip through storage).
5. A message from the webview with a malformed place (host validation).

---

### Task 1: place store

**Files:** `src/core/places.ts` (new), `src/extension/provider.ts` (`isPath` moves here); test `test/core/places.test.ts`.

**Produces:** `interface Place { open: Seg[][]; sel: Seg[] | null; view: "tree" | "table"; table?: Seg[] }`,
`isPath(p): p is Seg[]`, `isPlace(p): p is Place`, `remember(list: [string, Place][], uri, place, max = 50): [string, Place][]`
(drops the uri's old entry, appends, keeps the last `max`), `MAX_OPEN = 1000`.

- [ ] Failing tests: remember appends, moves an existing uri to the end, keeps the last 50; isPlace accepts a good place and
  refuses wrong view, a non-path in `open`, more than 1,000 open paths, a negative index, a bad table path.
- [ ] Implement; provider imports `isPath`; commit "feat: place store".

### Task 2: worker saves and restores the place

**Files:** `src/shared/protocol.ts`, `src/worker/handler.ts`; test `test/worker/handler.test.ts`.

**Produces:** ToWorker `{ t: "place"; selected: number }` and `load` gains `place?: { open: Seg[][]; sel: Seg[] | null }`;
FromWorker `{ t: "place"; open: Seg[][]; sel: Seg[] | null }`; `loaded` carries `focus` for a place load too.

- [ ] Failing tests: `place` → expanded paths in pre-order + selected path (sel null when out of range); capped at 1,000;
  load with a place → rows expanded, `loaded.focus` on the selected row; gone selection → nearest parent; no tree → no answer.
- [ ] Implement; commit "feat: the worker saves and restores the place".

### Task 3: webview and extension

**Files:** `src/shared/protocol.ts` (FromWebview `place`, `file.place?`), `src/webview/state.ts`, `src/webview/main.tsx`,
`src/extension/provider.ts`, `src/extension/extension.ts`, README, CHANGELOG later. Tests: `test/webview/state.test.ts`,
`test/integration/suite/index.ts`.

- [ ] Failing tests (webview): a first `file` with a place → worker load carries `{open, sel}`; `loaded.focus` selects the row;
  place view table → `table` request with its path; place view tree on a tabular root with defaultView auto → no table;
  `savePlaces()` posts `place` to the worker 500 ms after the last change (fake timers), and the worker's answer goes to the
  host with the view (and table path only in Table view).
- [ ] Failing test (integration): after opening a file, a place for it is stored; reopening sends it with the file.
- [ ] Implement: provider takes `context.workspaceState`, stores on `place` (validated), sends on `ready`; README feature line,
  roadmap item removed; commit "feat: remember the place in each file".
