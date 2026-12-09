# JSON Scope v0.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship v0.1 of the JSON Scope VS Code extension: a fast, read-only JSON/JSONL viewer (virtual tree, table, search, JSONPath, copy, error view) ready to publish.

**Architecture:** A `CustomReadonlyEditorProvider` reads file bytes in the extension host and posts them to a webview. The webview's UI thread (Preact + Signals) talks to a Web Worker that owns the parsed data, a flattened row model, search, JSONPath and table views; the UI only ever holds the visible row window. All data logic lives in pure modules under `src/core/`, unit-tested with vitest in Node.

**Tech Stack:** TypeScript, esbuild, Preact 11 + @preact/signals 2, jsonpath-plus 11, jsonc-parser 3, @vscode/codicons, vitest, @vscode/test-electron, @vscode/vsce.

**Spec:** `docs/superpowers/specs/2026-12-09-json-scope-design.md` (v0.1 row of section 9).

## Global Constraints

- Extension `name: json-scope`, `displayName: "JSON Scope — Fast JSON & JSONL Viewer"`, `license: MIT`, `engines.vscode: ^1.90.0`.
- Settings: `jsonScope.defaultView` (`auto|tree|table`, default `auto`), `jsonScope.showStatusBar` (default `true`), `jsonScope.suggestForLargeFiles` (default `true`), `jsonScope.largeFileMB` (default `5`).
- Files > 500 MB: do not read; show "too large" with an "Open as Text" button. 100–500 MB: deep expand (`*`) asks for confirmation.
- Zero network calls, zero telemetry. Webview CSP: no remote sources, nonce scripts, `worker-src blob:`.
- UI uses only `--vscode-*` CSS variables and the editor font; codicons only; no emoji; row height 22 px; indent 16 px; visible `--vscode-focusBorder` focus ring; honour `prefers-reduced-motion`.
- Search/JSONPath on-screen results capped at **1,000**, with "showing first N of M".
- `Response-*.json` (real customer data) is never committed; tests use synthetic fixtures.
- JSONPath runs with `eval: "safe"`.
- Integer literals that are not safe integers are kept exactly via `JSON.rawJSON(context.source)`.
- **Deviation from spec, builder's call:** `@tanstack/virtual-core` is dropped. Rows are a fixed 22 px, so the visible range is one line of arithmetic (Task 9).

## Review Focus

1. **Empty or whitespace-only file** → error view "The file is empty", not a crash or blank screen (test in Task 2).
2. **UTF-8 BOM at the start** (common in files from Windows tools) → parses normally (test in Task 2).
3. **Root is a primitive (`42`, `"x"`) or an empty `{}` / `[]`** → one row, no crash, table toggle disabled (tests in Tasks 2 and 4).
4. **Keys with `.`, `'`, `"`, spaces, the empty string or unicode** → copied paths are valid: `$['a.b']`, `data["a.b"]` (test in Task 1).
5. **CRLF JSONL with blank lines and a trailing newline** → no phantom invalid lines, and line numbers match the file (test in Task 2).

---

## File Structure

```
package.json, tsconfig.json, esbuild.mjs, vitest.config.ts
.gitignore, .vscodeignore, LICENSE, README.md, CHANGELOG.md
media/icon.svg, media/icon.png, scripts/icon.mjs
src/core/types.ts         shared types (Seg, Row, Stats, …)
src/core/path.ts          path formatting
src/core/parse.ts         JSON / JSONL parsing, stats, big-int fidelity
src/core/errors.ts        plain-English parse error explanation
src/core/tree.ts          TreeModel: flattened rows, expand/collapse/reveal
src/core/search.ts        key/value search
src/core/jsonpath.ts      JSONPath wrapper
src/core/table.ts         table columns, filter, sort, cells
src/shared/protocol.ts    message types (host↔webview, webview↔worker)
src/worker/handler.ts     pure dispatcher over core (testable)
src/worker/worker.ts      Worker entry: wires handler to postMessage
src/extension/extension.ts    activate: provider, commands, status bar, large-file prompt
src/extension/provider.ts     JsonScopeEditorProvider
src/extension/html.ts         webview HTML + CSP
src/webview/main.tsx      bootstrap, worker from Blob, message bridge
src/webview/state.ts      signals + worker client
src/webview/virtual.ts    visibleRange(), keyboard → action mapping
src/webview/App.tsx, Toolbar.tsx, Tree.tsx, Table.tsx, Results.tsx,
            Breadcrumbs.tsx, Inspector.tsx, ErrorView.tsx, styles.css
test/core/*.test.ts, test/worker/handler.test.ts, test/webview/virtual.test.ts
test/perf/perf.test.ts, scripts/gen-fixture.mjs
test/integration/runTest.ts, test/integration/suite/index.ts, test/fixtures/small.json, small.jsonl, invalid.json
.github/workflows/ci.yml, .github/workflows/publish.yml
```

---

### Task 1: Scaffold and path formatting

**Files:**
- Create: `package.json`, `tsconfig.json`, `esbuild.mjs`, `vitest.config.ts`, `.gitignore`, `.vscodeignore`, `LICENSE`
- Create: `src/core/types.ts`, `src/core/path.ts`
- Test: `test/core/path.test.ts`

**Interfaces:**
- Produces:
  - `type Seg = string | number` (types.ts)
  - `formatJsonPath(path: Seg[]): string`
  - `formatJsPath(path: Seg[], root = "data"): string`

- [ ] **Step 1: Init the repo and tooling**
  - `git init`. `.gitignore`: `node_modules/ dist/ out/ *.vsix .vscode-test/ Response-*.json test/fixtures/generated/`.
  - `.vscodeignore` excludes `src/ test/ scripts/ docs/ node_modules/ **/*.map Response-*.json .github/`.
  - `package.json` scripts:
    - `build`: `node esbuild.mjs`
    - `watch`: `node esbuild.mjs --watch`
    - `typecheck`: `tsc --noEmit`
    - `test`: `vitest run`
    - `test:int`: `node out/test/integration/runTest.js`
    - `package`: `vsce package`
  - Runtime deps: `preact`, `@preact/signals`, `jsonpath-plus`, `jsonc-parser`, `@vscode/codicons`.
  - Dev deps: `typescript`, `esbuild`, `vitest`, `@types/vscode@1.90`, `@types/node`, `@vscode/test-electron`, `@vscode/vsce`, `@resvg/resvg-js`.
  - `esbuild.mjs` builds three bundles:
    - `src/extension/extension.ts` → `dist/extension.js` (cjs, node, external `vscode`)
    - `src/webview/main.tsx` → `dist/webview.js` (iife, browser, `jsx: automatic`, `jsxImportSource: preact`)
    - `src/worker/worker.ts` → `dist/worker.js` (iife, browser)
  - It also copies `node_modules/@vscode/codicons/dist/codicon.{css,ttf}` to `dist/`.
  - `tsconfig`: strict, `lib: ["ES2023","DOM","WebWorker"]`, `jsx: react-jsx`, `jsxImportSource: preact`.
  - Add `src/core/json-raw.d.ts`, declaring `JSON.rawJSON`, `JSON.isRawJSON` and the reviver `context` parameter.
  - `LICENSE`: MIT, copyright holder from the owner's git config.

- [ ] **Step 2: Write the failing tests**

```ts
test("simple keys and indexes", () => {
  expect(formatJsonPath(["result", "items", 3, "name"])).toBe("$.result.items[3].name");
  expect(formatJsPath(["result", "items", 3, "name"])).toBe("data.result.items[3].name");
});
test("root", () => { expect(formatJsonPath([])).toBe("$"); expect(formatJsPath([])).toBe("data"); });
test("keys that need quoting", () => {
  expect(formatJsonPath(["a.b", "it's", "", "x y", "ü", "$ok", "1a"]))
    .toBe("$['a.b']['it\\'s']['']['x y'].ü.$ok['1a']");
  expect(formatJsPath(["a.b", 'q"', "", "_ok"])).toBe('data["a.b"]["q\\""][""]._ok');
});
```

- [ ] **Step 3: Run `npx vitest run test/core/path.test.ts`.** Expected: FAIL, module not found.
- [ ] **Step 4: Implement `path.ts`.**
  - A key can use dot form when it matches `/^[\p{L}_$][\p{L}\p{N}_$]*$/u`.
  - Otherwise use bracket form: JSONPath gets single quotes with `\` and `'` escaped, and the JS path uses `JSON.stringify(key)`.
- [ ] **Step 5: Run the tests.** Expected: PASS. Also run `npm run typecheck`. Expected: no errors.
- [ ] **Step 6: Commit** `chore: scaffold extension` and `feat(core): path formatting`. These are two commits: tooling first, then code.

---

### Task 2: Parsing JSON and JSONL

**Files:**
- Create: `src/core/parse.ts`
- Modify: `src/core/types.ts`
- Test: `test/core/parse.test.ts`

**Interfaces:**
- Consumes: `explainError` from Task 3. Write Task 3 first, or stub it to return `{ message: "Invalid JSON", line: 1, column: 1, context: [] }` until then.
- Produces, in types.ts:
  - `type JsonKind = "json" | "jsonl"`
  - `interface InvalidLine { invalid: true; line: number; raw: string; error: string }` — one per bad JSONL line
  - `interface Stats { bytes: number; nodes: number; parseMs: number; lines?: number; invalidLines?: number }`
  - `interface ExplainedError { message: string; line: number; column: number; context: { line: number; text: string }[] }`
  - `type ParseResult = { ok: true; root: unknown; stats: Stats } | { ok: false; error: ExplainedError; stats: Stats }`
- Produces, in parse.ts: `parseDocument(bytes: Uint8Array, kind: JsonKind): ParseResult`

- [ ] **Step 1: Write the failing tests** (`test/core/parse.test.ts`)

```ts
const enc = (s: string) => new TextEncoder().encode(s);
test("parses json and counts nodes", () => {
  const r = parseDocument(enc('{"a":[1,2,{"b":null}]}'), "json");
  expect(r.ok && r.root).toEqual({ a: [1, 2, { b: null }] });
  expect(r.stats.nodes).toBe(6); expect(r.stats.bytes).toBe(22);
});
test("strips UTF-8 BOM", () => {
  expect(parseDocument(enc("﻿[1]"), "json")).toMatchObject({ ok: true, root: [1] });
});
test("empty and whitespace-only file", () => {
  for (const s of ["", "  \n\t"]) {
    const r = parseDocument(enc(s), "json");
    expect(r.ok).toBe(false); expect(!r.ok && r.error.message).toBe("The file is empty");
  }
});
test("primitive and empty roots", () => {
  expect(parseDocument(enc("42"), "json")).toMatchObject({ ok: true, root: 42 });
  expect(parseDocument(enc("{}"), "json")).toMatchObject({ ok: true, root: {} });
});
test("keeps unsafe integers exact", () => {
  const r = parseDocument(enc('{"id":12345678901234567890,"n":1.5}'), "json");
  expect(JSON.stringify(r.ok && r.root)).toBe('{"id":12345678901234567890,"n":1.5}');
});
test("invalid json returns explained error", () => {
  const r = parseDocument(enc('{"a":1,}'), "json");
  expect(r.ok).toBe(false); expect(!r.ok && r.error.line).toBe(1);
});
test("jsonl with CRLF, blank lines and trailing newline", () => {
  const r = parseDocument(enc('{"a":1}\r\n\r\n{bad}\r\n{"a":2}\r\n'), "jsonl");
  expect(r.ok).toBe(true);
  const root = (r as any).root as unknown[];
  expect(root).toHaveLength(3);
  expect(root[1]).toMatchObject({ invalid: true, line: 3, raw: "{bad}" });
  expect(r.stats).toMatchObject({ lines: 3, invalidLines: 1 });
});
```

- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement `parseDocument`.**
  - Decode with `TextDecoder("utf-8")`. It strips the BOM by default.
  - **Big integers:**
    - Run a cheap pre-scan, `/[:\[,]\s*-?\d{16,}/`.
    - If it matches, parse with a reviver that returns `JSON.rawJSON(ctx.source)` for a number where `!Number.isSafeInteger(v) && /^-?\d+$/.test(ctx.source)`.
    - Otherwise use plain `JSON.parse`.
  - Count nodes with an iterative walk (no recursion, so depth can't overflow the stack). A RawJSON value counts as one leaf.
  - On a parse failure, call `explainError(text)`.
  - **JSONL:**
    - Split on `\n` and strip a trailing `\r`.
    - Skip lines that are only whitespace, but keep the 1-based file line numbers.
    - Bad lines become `InvalidLine` objects.
  - `parseMs` comes from `performance.now()`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): json/jsonl parsing with exact big integers`

---

### Task 3: Plain-English error explanation

**Files:**
- Create: `src/core/errors.ts`
- Test: `test/core/errors.test.ts`

**Interfaces:**
- Produces: `explainError(text: string): ExplainedError`. It is only called when `JSON.parse` has already failed.

- [ ] **Step 1: Write the failing tests.** Each case asserts `message` and `line`/`column`, which are 1-based:

| input | message | line:col |
|---|---|---|
| `'{\n  "a": 1,\n}'` | `Trailing comma: remove the comma before "}"` | 3:1 |
| `"{'a': 1}"` | `Strings and keys need double quotes, not single quotes` | 1:2 |
| `'{a: 1}'` | `Keys need double quotes` | 1:2 |
| `'{"a": 1 "b": 2}'` | `Missing comma between values` | 1:9 |
| `'{"a": 1} // x'` | `Comments are not allowed in JSON` | 1:10 |
| `'{"a": [1, 2'` | `Unexpected end of file: a "]" or "}" is missing` | 1:12 |

  Also assert that `context` holds up to 3 lines before and after the error line, with their real line numbers.

- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - Call `jsonc-parser`'s `parse(text, errors, { disallowComments: true, allowTrailingComma: false, allowEmptyContent: false })`.
  - Take the first error's `offset` and `error` code.
  - Pick the message with heuristics on the code and the characters around the offset:
    - `'` at the offset → single quotes
    - a letter where a property name is expected → unquoted key
    - a `,` before the offset, ignoring whitespace, with a `}`/`]` at it → trailing comma
    - `CommaExpected` → missing comma
    - `InvalidCommentToken` or a `/` at the offset → comments
    - offset ≥ length → unexpected end
  - Fallback: `Invalid JSON (<printParseErrorCode(code)>)`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): plain-English JSON error explanations`

---

### Task 4: TreeModel (flattened rows)

**Files:**
- Create: `src/core/tree.ts`
- Modify: `src/core/types.ts`
- Test: `test/core/tree.test.ts`

**Interfaces:**
- Produces, in types.ts:
  - `type ValueType = "object"|"array"|"string"|"number"|"boolean"|"null"|"invalid"`
  - `interface Row { index: number; depth: number; key: Seg | null; type: ValueType; preview: string; childCount: number; expanded: boolean }`
- Produces `class TreeModel` in tree.ts:
  - `constructor(root: unknown, opts?: { lineKeys?: boolean })`. When `lineKeys` is set, the root array shows the `InvalidLine.line` / file line number as its key (JSONL).
  - `get length(): number`
  - `rows(start: number, end: number): Row[]` (end is exclusive)
  - `toggle(index: number, expand: boolean, deep?: boolean): void`
  - `pathOf(index: number): Seg[]`
  - `valueAt(index: number): unknown`
  - `reveal(path: Seg[]): number`. It expands the ancestors and returns the row index, or -1.
- Produces, exported from tree.ts:
  - `typeOf(v: unknown): ValueType`. RawJSON → `"number"`, and `InvalidLine` → `"invalid"`.
  - `preview(v: unknown, max = 80): string`

- [ ] **Step 1: Write the failing tests**

```ts
const data = { team: { users: [{ name: "Ada", role: "admin", n: 8 }, { name: "B" }] }, s: "x" };
test("initial: root's children expanded one level", () => {
  const t = new TreeModel(data);
  expect(t.rows(0, t.length).map(r => [r.depth, r.key, r.type, r.childCount]))
    .toEqual([[0, "team", "object", 1], [0, "s", "string", 0]]);
});
test("expand, collapse, pathOf", () => {
  const t = new TreeModel(data);
  t.toggle(0, true); t.toggle(1, true);           // message, data
  expect(t.length).toBe(5);
  expect(t.pathOf(2)).toEqual(["team", "users", 0]);
  t.toggle(0, false); expect(t.length).toBe(2);
});
test("deep expand", () => { const t = new TreeModel(data); t.toggle(0, true, true); expect(t.length).toBe(9); });
test("reveal expands ancestors", () => {
  const t = new TreeModel(data);
  const i = t.reveal(["team", "users", 1, "name"]);
  expect(t.pathOf(i)).toEqual(["team", "users", 1, "name"]);
});
test("preview of collapsed object shows first string values", () => {
  expect(preview({ type: "user", name: "Ada Lovelace", n: 1, role: "admin" })).toBe("user · Ada Lovelace · admin");
});
test("primitive and empty roots", () => {
  expect(new TreeModel(42).rows(0, 1)[0]).toMatchObject({ depth: 0, key: null, type: "number", preview: "42" });
  expect(new TreeModel({}).length).toBe(1);
});
test("rows past the end are clipped", () => { expect(new TreeModel(data).rows(1, 99)).toHaveLength(1); });
```

- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - **Storage:** an array of entries `{ value, key, depth, parent: Entry | null, expanded }`.
    - A non-empty object or array root shows its children at depth 0, with the root itself hidden.
    - A primitive or empty root is a single row with `key: null`.
  - **Expand:** splice the children in after the entry.
  - **Collapse:** remove the following entries while their `depth` is greater than the entry's depth.
  - **Deep expand:** use an iterative DFS.
  - **`pathOf`:** walk up through `parent`.
  - **Previews:**
    - A string is JSON-quoted and truncated to `max` characters with `…`.
    - A collapsed object shows its first 3 string values joined with ` · `.
    - An array preview is empty, because `childCount` is shown instead.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): flattened tree model`

---

### Task 5: Search and JSONPath

**Files:**
- Create: `src/core/search.ts`, `src/core/jsonpath.ts`
- Modify: `src/core/types.ts`
- Test: `test/core/search.test.ts`, `test/core/jsonpath.test.ts`

**Interfaces:**
- Produces, in types.ts: `interface Hit { path: Seg[]; pathText: string; key: Seg | null; snippet: string }` and `interface HitList { items: Hit[]; total: number; capped: boolean }`
- Produces:
  - `search(root: unknown, query: string, opts: { regex?: boolean; limit?: number }): HitList`. The default limit is 1000.
  - `runJsonPath(root: unknown, expr: string, limit = 1000): HitList`. It throws `Error` with a readable message on a bad expression.

- [ ] **Step 1: Write the failing tests**

```ts
const d = { a: { Name: "Harbor", list: [{ Name: "Maple" }, { x: "harbor 2025" }] }, b: 5 };
test("matches keys and values, case-insensitive", () => {
  const r = search(d, "harbor", {});
  expect(r.items.map(h => h.pathText)).toEqual(["$.a.Name", "$.a.list[1].x"]);
  expect(search(d, "name", {}).total).toBe(2);
});
test("regex mode", () => { expect(search(d, "^Map", { regex: true }).items[0].pathText).toBe("$.a.list[0].Name"); });
test("cap", () => {
  const big = Array.from({ length: 1500 }, () => "hit");
  const r = search(big, "hit", {}); expect(r.items).toHaveLength(1000); expect(r.total).toBe(1500); expect(r.capped).toBe(true);
});
test("numbers match as text", () => { expect(search(d, "5", {}).items[0].path).toEqual(["b"]); });
test("jsonpath recursive + filter", () => {
  expect(runJsonPath(d, "$..Name").items.map(h => h.snippet)).toEqual(['"Harbor"', '"Maple"']);
  expect(runJsonPath(d, "$.a.list[?(@.Name == 'Maple')]").items[0].path).toEqual(["a", "list", 0]);
});
test("jsonpath does not execute arbitrary JS", () => {
  expect(() => runJsonPath(d, "$[?(globalThis.process.exit())]")).toThrow();
});
```

- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement both.**
  - **`search`:** an iterative walk.
    - For an empty query, return empty.
    - A key hit and a value hit on the same node count once.
    - Snippets use `preview` from Task 4.
  - **`runJsonPath`:**
    - Call `JSONPath({ path: expr, json: root, resultType: "all", eval: "safe", wrap: true })`.
    - Convert each `path` with `JSONPath.toPathArray`, drop the leading `"$"`, and turn numeric strings into numbers when the parent is an array.
    - Rethrow errors with the message `Invalid JSONPath: <msg>`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): search and JSONPath`

---

### Task 6: Table model

**Files:**
- Create: `src/core/table.ts`
- Test: `test/core/table.test.ts`

**Interfaces:**
- Produces:
  - `isTabular(v: unknown): boolean`. True for a non-empty array where at least one element is a plain object.
  - `columnsOf(arr: unknown[]): string[]`. The union of keys in order of first appearance. Add `"value"` first when any element is not an object.
  - `parseFilter(text: string): (cell: unknown) => boolean`
  - `tableView(arr: unknown[], cols: string[], sort: { col: string; dir: 1 | -1 } | null, filters: Record<string, string>): number[]`. Returns the indexes of the visible elements in order.
  - `cellText(v: unknown): string`

- [ ] **Step 1: Write the failing tests**

```ts
const rows = [{ name: "b", n: 10 }, { name: "a", n: 2, extra: true }, { invalid: true, line: 3, raw: "{x", error: "e" }, 7];
test("columns union + value", () => { expect(columnsOf(rows)).toEqual(["value", "name", "n", "extra", "invalid", "line", "raw", "error"]); });
test("filters", () => {
  expect(parseFilter(">5")(10)).toBe(true);  expect(parseFilter(">5")(2)).toBe(false);
  expect(parseFilter("<=2")(2)).toBe(true);  expect(parseFilter("=a")("a")).toBe(true);
  expect(parseFilter("!=a")("a")).toBe(false); expect(parseFilter("B")("abc")).toBe(true);
  expect(parseFilter(">5")("x")).toBe(false); expect(parseFilter("")(undefined)).toBe(true);
});
test("sort numeric then string, missing last", () => {
  const cols = columnsOf(rows);
  expect(tableView(rows, cols, { col: "n", dir: 1 }, {})).toEqual([1, 0, 2, 3]);
  expect(tableView(rows, cols, null, { name: "a" })).toEqual([1]);
});
test("cellText", () => { expect(cellText({ a: 1 })).toBe('{"a":1}'); expect(cellText(undefined)).toBe(""); expect(cellText("s")).toBe("s"); });
```

- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - **Column lookup:** a cell is `el[col]` for an object. In the `"value"` column it is the element itself, but only for non-objects.
  - **Numeric filters:** use `Number(cell)` and fail on `NaN`.
  - **Equality:** compare with `cellText(cell) === x`.
  - **Contains:** case-insensitive `includes`.
  - **Sorting:**
    - Numbers before strings. Numbers compare numerically, strings with `localeCompare`.
    - `undefined` always goes last.
    - The sort is stable.
  - **`cellText`:** compact JSON for objects/arrays, truncated to 200 characters.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): table columns, filters and sort`

---

### Task 7: Worker protocol and handler

**Files:**
- Create: `src/shared/protocol.ts`, `src/worker/handler.ts`, `src/worker/worker.ts`
- Test: `test/worker/handler.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 2 to 6.
- Produces, in protocol.ts:

```ts
export type ToWorker =
  | { t: "load"; bytes: ArrayBuffer; kind: JsonKind }
  | { t: "rows"; req: number; start: number; end: number }
  | { t: "toggle"; index: number; expand: boolean; deep?: boolean }
  | { t: "reveal"; path: Seg[] }
  | { t: "query"; req: number; mode: "search" | "regex" | "jsonpath"; q: string }
  | { t: "copy"; index: number; what: "path" | "jspath" | "value" | "key" }
  | { t: "table"; path: Seg[] }                      // [] = root
  | { t: "tableRows"; req: number; start: number; end: number; sort: { col: string; dir: 1 | -1 } | null; filters: Record<string, string> };
export type FromWorker =
  | { t: "loaded"; stats: Stats; total: number; tabularRoot: boolean }
  | { t: "parseError"; error: ExplainedError; stats: Stats }
  | { t: "rows"; req: number; start: number; rows: Row[]; total: number }
  | { t: "warn"; message: string }
  | { t: "changed"; total: number; focus?: number }
  | { t: "results"; req: number; hits: HitList } | { t: "queryError"; req: number; message: string }
  | { t: "copyText"; text: string }
  | { t: "tableMeta"; path: Seg[]; columns: string[]; count: number }
  | { t: "tableRows"; req: number; start: number; count: number; cells: string[][]; sourceIndex: number[] };
// host <-> webview
export type ToWebview = { t: "file"; bytes: Uint8Array; kind: JsonKind; defaultView: "auto" | "tree" | "table" } | { t: "tooLarge"; bytes: number } | { t: "command"; name: "search" | "jsonpath" | "tree" | "table" };
export type FromWebview = { t: "ready" } | { t: "copy"; text: string } | { t: "openAsText"; line?: number; column?: number } | { t: "stats"; stats: Stats } | { t: "warn"; message: string };
```

- Produces, in handler.ts: `createHandler(post: (m: FromWorker) => void): (m: ToWorker) => void`

- [ ] **Step 1: Write the failing tests.**
  - Use a `post` spy, feed it an encoded fixture and check:
    - `load` → `loaded` with `total` 2
    - `rows` → 2 rows
    - `toggle` → `changed`
    - `copy` of `what: "path"` on row 0 → `copyText` `"$.team"`
    - `query` jsonpath → `results`
    - a bad jsonpath → `queryError`
    - `table` on `["team","users"]` → `tableMeta` with columns
    - `tableRows` → cells
    - `load` of invalid bytes → `parseError`
    - JSONL `load` → `tabularRoot: true`
- [ ] **Step 2: Run the tests.** Expected: FAIL.
  - Also test that a JSON `load` with a duplicate key (`{"a":1,"a":2}`) posts `loaded` and then `{ t: "warn", message: 'Duplicate key "a" at $ (last value shown)' }`.
- [ ] **Step 3: Implement `createHandler`.**
  - It holds `root`, `TreeModel` and the current table `(arr, cols)` in a closure.
  - **Duplicate keys:** after posting `loaded`, scan for duplicates with `jsonc-parser`'s `visit` (a per-object key `Set` stack).
    - JSON only; skip it for JSONL.
    - Post at most one `warn`, for the first duplicate found.
    - The webview relays it to the host as `{ t: "warn" }`, which calls `showWarningMessage`.
  - `copy` `value` uses `JSON.stringify(v, null, 2)`. A string value is copied raw, without quotes.
  - `worker.ts` is just `const h = createHandler(m => postMessage(m)); onmessage = e => h(e.data);`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(worker): protocol and handler`

---

### Task 8: Extension host

**Files:**
- Create: `src/extension/extension.ts`, `src/extension/provider.ts`, `src/extension/html.ts`
- Modify: `package.json` (`main: ./dist/extension.js`, `contributes`, `activationEvents: ["onStartupFinished"]`)
- Test: `test/integration/runTest.ts`, `test/integration/suite/index.ts`, `test/fixtures/small.json`, `small.jsonl`, `invalid.json`

**Interfaces:**
- Consumes: the `ToWebview` / `FromWebview` types from Task 7.
- Produces:
  - View types `jsonScope.lines` (priority `default`; `*.jsonl`, `*.ndjson`, `*.jsonlines`) and `jsonScope.viewer` (priority `option`; `*.json`, `*.geojson`, plus the three JSONL patterns). One provider class serves both.
  - Commands, all with category `JSON Scope`: `jsonScope.openWith`, `jsonScope.openFile`, `jsonScope.openAsText`, `jsonScope.search`, `jsonScope.jsonPath`, `jsonScope.showTree`, `jsonScope.showTable`.

- [ ] **Step 1: Contribute to `package.json`.**
  - **Menus:**
    - `editor/title`: `jsonScope.openWith`, icon `$(json)`, when `resourceExtname =~ /\.(json|geojson)$/ && activeEditor == workbench.editors.files.textFileEditor`.
    - `editor/title`: `jsonScope.openAsText`, icon `$(go-to-file)`, when `activeCustomEditorId =~ /^jsonScope\./`.
    - `explorer/context`: `jsonScope.openWith`, when `resourceExtname =~ /\.(json|geojson|jsonl|ndjson|jsonlines)$/`.
  - **Keybinding:** `ctrl+f` / `cmd+f` → `jsonScope.search`, when `activeCustomEditorId =~ /^jsonScope\./`.
  - **Configuration:** the 4 settings from Global Constraints.
- [ ] **Step 2: Implement `provider.ts`.**
  - `JsonScopeEditorProvider implements vscode.CustomReadonlyEditorProvider`:
    - `openCustomDocument(uri) → { uri, dispose(){} }`
    - `resolveCustomEditor(doc, panel)`
  - `resolveCustomEditor`:
    - `stat` the file. Above 500 MB, post `tooLarge`. Otherwise `readFile` and post `file` once the webview sends `ready`.
    - The kind is `jsonl` for `.jsonl/.ndjson/.jsonlines` and `json` otherwise.
    - Handle the webview's messages:
      - `copy` → `vscode.env.clipboard.writeText`, then the status message "Copied"
      - `openAsText` → `vscode.commands.executeCommand("vscode.openWith", uri, "default")`, then reveal `line`/`column` with `TextEditor.revealRange`
      - `stats` → update the status bar
  - Register with `{ webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false }`.
  - Keep a `Map<panel, uri>` and track the active panel so commands can post `{ t: "command" }` to it.
- [ ] **Step 3: Implement `html.ts`.**
  - The page links `dist/codicon.css` and loads `dist/webview.js` with a nonce.
  - It passes the worker URI as `data-worker` on `<body>`.
  - CSP: `default-src 'none'; img-src ${csp} data:; style-src ${csp} 'unsafe-inline'; font-src ${csp}; script-src 'nonce-${n}'; worker-src blob:; connect-src ${csp};`
  - `localResourceRoots: [dist]`.
- [ ] **Step 4: Implement `extension.ts`.**
  - **Activation:** register the provider for both view types and register the commands.
    - `openWith(uri?)` takes the explorer argument or the active tab's uri and runs `vscode.openWith(uri, "jsonScope.viewer")`.
    - `openFile` → `showOpenDialog` with a JSON/JSONL filter, then `openWith`.
  - **Status bar item:** shows `${nodes.toLocaleString()} nodes · ${MB} MB`. It's visible only while a JSON Scope panel is active and `showStatusBar` is on.
  - **Large-file prompt:**
    - Watch `window.tabGroups.onDidChangeTabs` for opened `TabInputText` tabs with a `.json` uri.
    - If `suggestForLargeFiles` is on and the size is above `largeFileMB` MB, ask once per uri per session: "This JSON file is X MB. Open it in JSON Scope?" with the buttons `Open in JSON Scope` and `Don't ask again`.
    - "Don't ask again" sets `suggestForLargeFiles` to false globally.
- [ ] **Step 5: Write the integration test.**
  - Activate the extension, then run `vscode.openWith` on the fixture `small.json` with `jsonScope.viewer`.
  - Assert that the active tab's `input` is a `TabInputCustom` with `viewType === "jsonScope.viewer"`.
  - Opening `small.jsonl` normally (`vscode.open`) gives `viewType === "jsonScope.lines"`.
  - Build the test files with `tsc -p test/integration` into `out/`.
- [ ] **Step 6: Run** `npm run build && npm run test:int`. Expected: 2 passing.
- [ ] **Step 7: Commit** `feat(extension): custom editor, commands, status bar, large-file prompt`

---

### Task 9: Webview shell and virtual tree

**Files:**
- Create: `src/webview/main.tsx`, `state.ts`, `virtual.ts`, `App.tsx`, `Tree.tsx`, `Breadcrumbs.tsx`, `Inspector.tsx`, `ErrorView.tsx`, `styles.css`
- Test: `test/webview/virtual.test.ts`

**Interfaces:**
- Consumes: the Task 7 protocol.
- Produces:
  - `visibleRange(scrollTop: number, viewportH: number, total: number, rowH = 22, overscan = 10): { start: number; end: number }`
  - `keyAction(key: string, row: Row | undefined): "up"|"down"|"pageUp"|"pageDown"|"home"|"end"|"expand"|"collapse"|"parent"|"child"|"toggle"|"deep"|"copy"|null`

- [ ] **Step 1: Write the failing tests**

```ts
test("visibleRange", () => {
  expect(visibleRange(0, 220, 1000)).toEqual({ start: 0, end: 20 });
  expect(visibleRange(2200, 220, 1000)).toEqual({ start: 90, end: 120 });
  expect(visibleRange(21900, 220, 1000)).toEqual({ start: 985, end: 1000 });
  expect(visibleRange(0, 220, 0)).toEqual({ start: 0, end: 0 });
});
test("keyAction", () => {
  const obj = { expanded: false, childCount: 2 } as Row, open = { expanded: true, childCount: 2 } as Row, leaf = { childCount: 0 } as Row;
  expect(keyAction("ArrowRight", obj)).toBe("expand"); expect(keyAction("ArrowRight", open)).toBe("child");
  expect(keyAction("ArrowLeft", open)).toBe("collapse"); expect(keyAction("ArrowLeft", leaf)).toBe("parent");
  expect(keyAction("Enter", obj)).toBe("toggle"); expect(keyAction("*", obj)).toBe("deep");
});
```

- [ ] **Step 2: Run the tests.** Expected: FAIL. **Step 3: implement `virtual.ts`.** **Step 4: run.** Expected: PASS.
- [ ] **Step 5: Build the webview.**
  - **`main.tsx`:**
    - Fetch `body.dataset.worker`, wrap it in a `Blob`, then `new Worker(URL.createObjectURL(blob))`.
    - Bridge `acquireVsCodeApi()` messages.
    - On `file`, transfer `bytes.buffer` to the worker.
  - **`state.ts`:** signals `total`, `rowCache: Map<number, Row>`, `selected`, `selectedPath`, `view: "tree" | "table" | "results"`, `stats`, `error`.
    - Each request carries an incrementing `req` id, and stale replies are ignored.
    - On `changed`, clear `rowCache`.
  - **`Tree.tsx`:**
    - A spacer `div` of `total*22` px.
    - An absolutely positioned window of rows from `visibleRange`; rows not in the cache render as blank 22 px.
    - `role="tree"`, rows `role="treeitem"` with `aria-level`, `aria-expanded`, `aria-setsize`/`aria-posinset` (omit when unknown) and `aria-selected`.
    - One roving `tabindex`.
    - Keyboard through `keyAction`:
      - `parent` selects the nearest previous row with a smaller depth.
      - `child` selects the next row.
      - `deep` asks `confirm` when `stats.bytes > 100*1024*1024`.
      - `copy` (Ctrl/Cmd+C) copies the value.
    - Double-click toggles.
    - A codicon chevron rotates over 100 ms.
  - **`Breadcrumbs.tsx`:** clickable path segments that send `reveal`.
  - **`Inspector.tsx`:** a bottom bar with the path text, type, length, and the buttons Copy path, Copy JS path, Copy value and Copy key, each with an `aria-label`.
  - **`ErrorView.tsx`:** shows the message, `Line L, column C`, the context lines with a caret line, and a "Go to error" button that posts `openAsText`. The `tooLarge` message renders here too, with an "Open as Text" button.
  - **`styles.css`:**
    - Only `--vscode-*` variables. The font is `var(--vscode-editor-font-family)`.
    - Key colour `--vscode-debugTokenExpression-name`, strings `-string`, numbers `-number`, booleans/null `-boolean`.
    - Selection `--vscode-list-activeSelectionBackground/Foreground`; hover `--vscode-list-hoverBackground`.
    - `:focus-visible` gets `outline: 1px solid var(--vscode-focusBorder)`.
    - Add `@media (prefers-reduced-motion: reduce) { * { transition: none } }`.
- [ ] **Step 6: Verify manually.**
  - Run `npm run build`, then press F5 using the `.vscode/launch.json` "Run Extension" config, which this task adds.
  - Open `test/fixtures/small.json` with JSON Scope.
  - Check:
    - The tree renders.
    - Arrows, Enter and `*` work.
    - Copy path puts `$.…` on the clipboard.
    - `invalid.json` shows the error view, and "Go to error" jumps to the right line.
    - It looks correct in Dark+, Light+ and High Contrast.
- [ ] **Step 7: Commit** `feat(webview): virtual tree, breadcrumbs, inspector, error view`

---

### Task 10: Query bar, results and table view

**Files:**
- Create: `src/webview/Toolbar.tsx`, `Results.tsx`, `Table.tsx`
- Modify: `src/webview/App.tsx`, `state.ts`, `styles.css`

**Interfaces:**
- Consumes: the Task 7 protocol (`query`, `table`, `tableRows`); `visibleRange` and `keyAction` from Task 9.
- Produces: none for later tasks.

- [ ] **Step 1: Build `Toolbar.tsx`.**
  - A Tree/Table segmented toggle. Table is disabled unless the root is tabular or the selected node is an array of objects ("Show as Table" uses the selected path).
  - A mode dropdown (Search / Regex / JSONPath) and an input with a visible label (visually hidden `<label>`).
  - Debounce 250 ms for Search and Regex. JSONPath runs on Enter.
  - Esc clears the query and returns to the tree.
  - On the right: `24.6 MB · 412,903 nodes · 73 ms`.
  - **Initial view:**
    - With `defaultView: auto`: table if `tabularRoot`, otherwise tree.
    - `tree` and `table` force that view.
  - Host `command` messages focus the input in the right mode or switch views.
- [ ] **Step 2: Build `Results.tsx`.**
  - A virtual list of hits showing `pathText` and the snippet, with `aria-live="polite"` count text: `Showing first 1,000 of 4,512 matches`, `12 matches` or `No matches`.
  - `queryError` shows inline under the input, in `--vscode-inputValidation-errorBorder`.
  - Enter or click → `reveal` → switch to the tree with that row selected and scrolled into view.
- [ ] **Step 3: Build `Table.tsx`.**
  - A sticky header row with a resizable (pointer drag) and sortable column header for each column. Clicking cycles asc → desc → none, and `aria-sort` is set.
  - Filter inputs under the header, debounced 250 ms, with `placeholder="filter: text, =x, !=x, >n, <=n"` and an `aria-label`.
  - The body uses fixed 22 px rows through `visibleRange` and requests `tableRows`.
  - Invalid JSONL rows are tinted `--vscode-inputValidation-errorBackground`, with a codicon `error` icon and the error as `title`.
  - Uses `role="grid"`.
  - Double-click a row → reveal `sourceIndex` in the tree.
- [ ] **Step 4: Verify manually** in the F5 host:
  - Search "delta" in a generated 20 MB fixture: results appear without freezing scrolling, and Enter reveals the node.
  - `$..Name` works.
  - Open `small.jsonl`: it opens as a table, sorts and filters, and the bad line is tinted.
  - Ctrl+F focuses the search.
- [ ] **Step 5: Commit** `feat(webview): query bar, results list, table view`

---

### Task 11: Performance check and fixture generator

**Files:**
- Create: `scripts/gen-fixture.mjs`, `test/perf/perf.test.ts`

**Interfaces:**
- Consumes: `parseDocument` from Task 2, `TreeModel` from Task 4, `search` from Task 5.

- [ ] **Step 1: Write `scripts/gen-fixture.mjs <MB> <out>`.**
  - It writes neutral, typical JSON: `{ meta, items: [...records] }`. Each record mixes scalars, an address, ~20 attributes, a short history and a ~20-level nested chain, plus occasional unicode strings and big integers.
  - It uses a seeded PRNG so the output is deterministic. Default output: `test/fixtures/generated/<MB>mb.json`.
- [ ] **Step 2: Write the perf test.**
  - Generate 20 MB in `beforeAll` if it is missing.
  - Assert that `parseDocument` + `new TreeModel(root)` + `rows(0, 60)` takes **< 1000 ms**.
  - Assert that `search(root, "delta", {})` takes **< 1000 ms**.
  - Exclude it from the default `vitest run` with `vitest.config.ts` `exclude`. Run it with `npm run test:perf` (add the script).
- [ ] **Step 3: Run** `npm run test:perf`. Expected: PASS.
  - Also run it once against a real 18.7 MB API response used as a local sample (not committed). Record the timings in the commit message.
- [ ] **Step 4: Commit** `test: perf check with synthetic 20 MB fixture`

---

### Task 12: Icon, docs, CI and release package

**Files:**
- Create: `media/icon.svg`, `scripts/icon.mjs`, `media/icon.png`, `README.md`, `CHANGELOG.md`, `.github/workflows/ci.yml`, `.github/workflows/publish.yml`
- Modify: `package.json` (`icon`, `publisher`, `repository`, `galleryBanner`, `categories: ["Formatters","Visualization","Other"]`, `keywords`)

- [ ] **Step 1: Create the icon.**
  - `media/icon.svg`: a 128×128 rounded square in a single accent colour with a white `{ }` and a small lens circle. It must stay legible at 16 px.
  - `scripts/icon.mjs` renders it to `media/icon.png` with `@resvg/resvg-js`.
  - Contribute the activity-bar icon later, in v0.3.
- [ ] **Step 2: Write `README.md`.**
  - One-line pitch, then the feature list for v0.1 and "Coming in v0.2/v0.3" from spec section 9.
  - A keyboard table, the settings table, and a **Privacy** section: no network, no telemetry.
  - The size limits from the spec's Goals.
  - Screenshots go in `media/screenshots/`. The owner captures them from the F5 host using generated fixtures, never the real file.
- [ ] **Step 3: Write `CHANGELOG.md`** with `## 0.1.0 — <date>`.
- [ ] **Step 4: Set up CI.**
  - **`ci.yml`:**
    - Runs on push and PR, on `ubuntu-latest` with Node 22.
    - Steps: `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `xvfb-run -a npm run test:int`, `npx vsce package`.
    - Uploads the `.vsix` as an artifact.
  - **`publish.yml`:** on tag `v*`, does the same build and then runs `npx vsce publish -p ${{ secrets.VSCE_PAT }}`.
- [ ] **Step 5: Verify the release.**
  - Run `npm run typecheck && npm test && npm run build && npx vsce package`. Expected: `json-scope-0.1.0.vsix` is created, with no warnings about a missing icon, license or repository.
  - Run `npx vsce ls` and confirm that no `Response-*.json`, `src/` or `test/` files are listed.
  - Install the `.vsix` into normal VS Code (`code --install-extension json-scope-0.1.0.vsix`).
  - Open a real 18.7 MB API response used as a local sample (not committed) and confirm:
    - The large-file prompt appears.
    - The tree renders in under 1 s.
    - Search, JSONPath, copy and the table on its main array work.
- [ ] **Step 6: Commit** `docs: README, changelog, icon; ci: build and publish workflows`

**Owner actions before publishing (not automated):**
- create the Marketplace publisher and set `publisher` in `package.json`
- add the `VSCE_PAT` secret
- create the GitHub repo and push
- capture the screenshots
- tag `v0.1.0`
