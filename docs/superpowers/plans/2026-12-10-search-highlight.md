# Search Highlight Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Search matches highlighted in the tree; F3 / Shift+F3 step through them.

**Architecture:** Webview-only state (`hitCursor`, `nextHit`, `revealHit`, `hitPaths`) in `src/webview/state.ts`; the
tree marks rows with existing `matchParts`; host keybindings forward F3 as webview commands.

**Tech Stack:** Preact signals, VS Code extension API, vitest.

**Spec:** docs/superpowers/specs/2026-12-10-search-highlight-design.md

## Global Constraints

- Only the visible rows are marked; no worker change.
- Keybindings only when `activeCustomEditorId =~ /^jsonScope\./`.

## Review Focus

1. Hits changing under the cursor (structural edit, reload re-run, new query): F3 never goes out of range or to a stale index.
2. F3 with no results, with one result, and at both ends (wrap).
3. JSONPath results (no text pattern): rows marked, no text marks, F3 works.
4. F3 pressed in the search box: does not break typing or Enter.
5. Regex with empty matches or special characters: tree marking does not hang or throw.

---

### Task 1: F3 / Shift+F3 and the match cursor

**Files:** Modify `src/webview/state.ts`, `src/webview/Results.tsx`, `src/webview/Toolbar.tsx` (key handler),
`src/shared/protocol.ts` (command names), `src/extension/extension.ts`, `package.json`. Test `test/webview/state.test.ts`,
`test/integration/suite/index.ts`.

- [ ] Failing tests (state): after results [a,b,c], `nextHit(1)` sends reveal a, then b, c, a (wrap); `nextHit(-1)` from
  fresh results reveals c; note "Match 2 of 3"; capped list note "Match 1 of the first 3 (10 found)"; no hits → note
  "No search results. Search first (Ctrl+F)." and nothing sent; `revealHit(1)` then `nextHit(1)` → c; hits shrinking
  under the cursor clamps; a host `{t:"command", name:"nextMatch"}` does `nextHit(1)`.
- [ ] Implement; Results uses `revealHit(i)`.
- [ ] Integration: `jsonScope.nextMatch` / `jsonScope.previousMatch` keybindings f3 / shift+f3 contributed with the
  JSON Scope `when`.
- [ ] Commit "feat: F3 and Shift+F3 step through search matches".

### Task 2: Matches marked in the tree

**Files:** `src/webview/state.ts` (`hitPaths` computed), `src/webview/Tree.tsx`, `src/webview/styles.css` (or the
stylesheet in use). Test `test/webview/state.test.ts`.

- [ ] Failing test: `hitPaths` holds the listed paths; cleared with the query.
- [ ] Tree: key (string) and preview marked with `matchParts(…, hitPattern)`; row class `hit` when its path is listed.
- [ ] README feature line, Limitations line (F3 covers the listed 1,000). Commit "feat: search matches marked in the tree".
