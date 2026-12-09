# JSON Scope 0.4 — Undo/redo via a real VS Code document

Date: 2026-12-09 · Status: draft for approval · Release: 0.4.0 (its own release, see "Release")

## 1. Intent

Today an edit in JSON Scope is written to the file the moment it is saved in the value panel or a table cell, and
there is no undo (README: "edit the value back, or use version control"). That is the riskiest thing about the
extension, and the coming editing features (0.6 delete/rename/add, 0.7 format/minify/sort) would make it worse.

The owner chose to make JSON Scope behave like any VS Code editor instead of bolting an undo history onto
instant writes: edits make the tab dirty (●), **Ctrl+S** writes them, and VS Code's own **Undo/Redo**,
**Revert File** and hot-exit backup work. This also delivers the roadmap's "Undo and redo, and hot-exit backup"
(README, Coming soon v0.2) and is what the original design already intended (main design doc §3: "uses
`CustomEditorProvider` with its own document model").

## 2. Goals, non-goals, anti-goals

**Goals**
- An edit changes the document in memory and marks the tab dirty; it is written to disk only on Save (Ctrl+S,
  File → Save, Save All, auto-save if the user has it on).
- Undo / Redo (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z, Edit menu) step through edits, including back past a save
  (the tab becomes dirty again), exactly as in a text editor.
- Undo restores the **exact** previous text of the value (formatting, indentation, line endings), not a re-printed one.
- The tree, table and value panel show the undone/redone value immediately, without re-parsing
  the file and without collapsing the user's expanded nodes. (Search results are not refreshed — see §5.5.)
- **Revert File** drops unsaved edits and reloads from disk.
- **Hot exit**: closing VS Code with unsaved edits and reopening restores them (VS Code's backup mechanism).
- Save As works.
- Closing a dirty tab asks Save / Don't Save / Cancel (VS Code does this once the document reports edits).

**Non-goals (this release)**
- Reacting to the file changing on disk while it is open: that is 0.5 (auto-reload). In 0.4, Save simply writes
  the in-memory text (see §6, "Known gap").
- Delete/rename/add, format/minify/sort: 0.6 and 0.7. They will reuse this edit mechanism.
- Several editors on the same document (`supportsMultipleEditorsPerDocument` stays `false`).
- Undo of typing inside the value-panel textarea or a cell input while it is open: that is the input's own native undo.

**Anti-goals** (a failure even if it works)
- An edit, undo or save rewrites the whole file differently (reformats, reorders keys, changes line endings or drops the BOM).
- Undo/redo re-parses the file or collapses the tree on large files.
- Ctrl+Z typed inside an open editor input undoes a *document* edit instead of the typing.
- Unsaved edits are lost silently (on close, crash or VS Code restart).

## 3. Constraints

- Files over ~50 MB are not synced to extensions as `TextDocument`, so `CustomTextEditorProvider` is ruled out;
  the provider becomes `vscode.CustomEditorProvider<JsonScopeDocument>` with its own document.
- Engine `^1.90`; files up to 500 MB. The extension host may hold the document text while it has edits (see §5.1).
- Webview messages are untrusted: every new message is validated in the host as today (`provider.ts`, `onMessage`).
- BOM and line endings are preserved, as `writeValue` does today.
- Tests: Vitest unit tests (`test/`), and VS Code integration tests (`test/integration/suite/index.ts`) that CI
  runs on VS Code stable and 1.90.0.

## 4. Approaches

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | Keep instant writes; add an undo stack in the viewer that writes the previous value back | ~2–3 days, behaviour unchanged; history lost on close, no dirty dot, no hot exit, no Revert | not picked |
| **B** | **`CustomEditorProvider` with a document model: dirty state, Ctrl+S, VS Code undo/redo, revert, backup** | ~1 week; editing changes from "instant" to "save when ready"; review-then-save protects 0.6/0.7 bulk edits | **picked by the owner** |
| C | `CustomTextEditorProvider` on a `TextDocument` (undo/save for free) | Does not work above ~50 MB, which is the reason this extension exists | ruled out |

## 5. Design

### 5.1 Document model (extension host)

`JsonScopeDocument implements vscode.CustomDocument`:
- `uri`, `kind` ("json" | "jsonl"), `bom` (boolean).
- `text: string | null` — the current content (with unsaved edits), without BOM. Loaded lazily on the first edit
  (or from a backup), then kept until the document is disposed. Browsing alone never holds the text in the host
  (the webview gets bytes as today). *Builder's call:* whether to drop it again after save.
- `savedVersion`, `version` (counters) are not needed if VS Code's edit stack is used as below; dirtiness is
  tracked by VS Code from the fired edits.

An **edit record** is a pure text replacement plus what the viewer needs to show it:
`{ path: Seg[]; offset: number; oldText: string; newText: string }` — computed with the existing
`editAt(text, kind, path, json)` (`core/edit.ts`), with `oldText` = the slice it replaces. Undo applies
`{offset, length: newText.length, content: oldText}`; redo applies the forward edit. VS Code's undo stack is
strictly LIFO, so offsets stay valid.

The pure part (apply / undo / redo of edit records on a string) lives in `src/core/edit.ts` (or a new
`src/core/document.ts`) so it is unit-tested without VS Code.

### 5.2 Flow

1. **Edit**: webview sends `{t:"edit", path, json}` (unchanged message). Host validates (`jsonError`, as today),
   ensures `text` is loaded, computes the edit record, applies it to `text`, fires
   `onDidChangeCustomDocument({ document, label: "Edit <JSONPath>", undo, redo })`, and posts
   `{t:"edited", path, json}` to the webview (unchanged), which updates the worker as today.
2. **Undo / Redo** (called by VS Code): apply the reverse / forward edit to `text`, then post to the webview the
   value now at `path`: `{t:"edited", path, json: <oldText or newText>}`. The worker's existing `edit` handler
   updates the node in place (`handler.ts:139`).
   - Edge case: a JSONL line restored to an **invalid** line (undoing a fix). The worker must accept non-JSON text
     for a whole JSONL line and show it as an invalid row, the way the loader does (`core/parse.ts`), instead of
     warning. Either a flag on the message or the worker trying `parseText` and falling back. *Builder's call.*
3. **Save**: write `bom + text` to `uri` with `vscode.workspace.fs.writeFile`. If `text` is null (no edits), no-op.
   **Save As**: same, to the target URI.
4. **Revert**: `text = null`, re-read the file, and send the webview a fresh `{t:"file", …}` so it reloads.
   (A full reload is acceptable here; expansion state is lost.)
5. **Backup** (hot exit): write `bom + text` to `context.destination`; return `{ id, delete }` as the API requires.
   **Open with `backupId`**: `openCustomDocument` reads the backup file into `text`; the webview is then sent those
   bytes instead of the disk file's, and the document reports itself dirty.
   *Builder to verify* how VS Code marks a restored backup dirty for custom editors (in the API, the document is
   dirty when opened from a backup).
6. **Close** with unsaved edits: VS Code's own prompt.

### 5.3 Keyboard and focus

- Ctrl+Z / Ctrl+Y while the tree, table or results has focus: VS Code's undo/redo for the custom editor.
- Ctrl+Z inside an `<input>` or `<textarea>` (cell editor, value-panel editor, query box, filters): must undo the
  typing only. **Builder to verify on VS Code 1.90 and stable** how webview focus routes `undo`, and, if needed,
  stop the key in those inputs (they are only open briefly; the value-panel editor already handles keys itself).

### 5.3a Typing that has not been applied yet *(design call)*

Text typed in the value-panel editor or a cell editor is **not** a document edit until it is applied
(Enter / Ctrl+Enter / Apply); it does not make the tab dirty, and closing the tab drops it like closing a dialog.
Two rules keep it from being lost by surprise:
- **Ctrl+S inside an open editor applies first, then saves** the file (the webview stops the key, applies, and asks
  the host to save once the edit has landed). This is what a text-editor user expects Ctrl+S to do.
- **Undo/redo do not close an open editor.** Today the webview's `edited` handler clears `panelEdit`
  (`state.ts:162`); undo/redo messages must leave an open editor and its typing alone (e.g. a flag on the message,
  or a separate message type). An undo that changes the very value being edited leaves the editor open; applying
  then replaces the value as usual.

### 5.3b Open as Text with unsaved edits *(design call)*

`openAsText` (`provider.ts:13`) opens the file on disk, which lacks unsaved edits; editing that text copy and then
pressing Ctrl+S in JSON Scope would overwrite it. When the document is dirty, all three entry points (the command,
the error view's "Go to error", the "Too long to edit here" hint) first ask:
**"JSON Scope has unsaved edits. Save them first?" — Save and Open / Open Without Them / Cancel.**
"Open Without Them" keeps the JSON Scope tab and its edits. *Builder to verify* whether `vscode.openWith(uri,
"default")` replaces the custom-editor tab in the same group (which would trigger VS Code's own close prompt); if
it does, the save question above makes that prompt redundant and the flow must not ask twice.

### 5.4 Wording in the UI and docs

Saving in the value panel or a cell no longer writes to disk; it **applies** the change to the document.
- Value panel: "Save" button → **"Apply"**; hint "Ctrl+Enter saves to the file" → "Ctrl+Enter applies · Ctrl+S saves the file".
  "Saving…" → "Applying…".
- Comments in `Table.tsx` / `state.ts` that say "saves to the file".
- README: Editing bullet (drop "There is no undo"; describe dirty tab, Ctrl+S, Ctrl+Z, Revert), Keyboard table
  (Ctrl+Z / Ctrl+Y / Ctrl+S), Limitations ("v0.1 is read-only" — remove), Coming soon (remove what shipped).

### 5.5 Search results *(design call)*

Search results already go stale after an edit today (the webview's `changed` handler never re-runs the query).
0.4 keeps that behaviour: re-running a query on every edit can take seconds on large files and would move the
selected result. The selected result's value in the value panel *is* fresh (it is read by path). Refreshing results
belongs with 0.9 (search hits in the tree), which reworks search anyway.

## 6. Known gap (until 0.5)

If the file changes on disk while JSON Scope has unsaved edits, Save overwrites the disk version. Today's code
re-reads the file on every edit; the new model holds the text from the first edit. *Builder's call:* a cheap
guard — compare the file's `mtime` at save with the one seen when `text` was loaded and, if it changed, ask
"The file changed on disk. Overwrite / Revert" — is welcome if it is small; otherwise leave it to 0.5 and note it
in the README Limitations.

## 7. Tests

- Unit: edit records — apply, undo, redo round-trip to identical text (JSON and JSONL, CRLF, BOM, multi-line
  values re-indented, undo past a second edit).
- Worker: `edit` with an invalid JSONL line text marks the row invalid (§5.2 edge case).
- Integration (`test/integration/suite`): edit → document dirty → undo → content back → redo → save → file on
  disk has the edit; revert reloads; Save As writes to the new path.
- Webview: undo/redo messages leave an open editor and its text alone; Ctrl+S in an open editor applies, then saves.
- Integration: Open as Text on a dirty document asks first; "Open Without Them" keeps the edits.
- Manual: hot exit (close VS Code with unsaved edits, reopen); Ctrl+Z in an input vs. in the tree.

## 8. Release

*(Design calls.)* Before this work starts, 0.3.0 is cut from `feat/ui-polish`: CHANGELOG section, version 0.3.0,
`chore: release 0.3.0`, tag `v0.3.0`. The same release adds the summary step the owner asked for: `publish.yml`
creates a **GitHub Release whose notes are that version's CHANGELOG section** (job gets `permissions: contents: write`;
the Marketplace shows the CHANGELOG already). The owner approves the push of 0.3.0 before anything is published.

0.4 is built on a branch `feat/undo-redo` from the `v0.3.0` commit, so it does not wait on the push. It is then its
own release the same way: CHANGELOG summary, 0.4.0, `chore: release 0.4.0`, tag `v0.4.0`, push only after the
owner approves.

## 9. Left to the builder

File layout of the document model; whether `text` is dropped after save; the invalid-JSONL-line mechanism; the
mtime guard (§6); exact undo labels.
