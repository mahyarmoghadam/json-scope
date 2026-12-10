# 0.8 JSONC: comments and trailing commas — design

## Intent

Config files (`tsconfig.json`, VS Code `settings.json`, `.jsonc`, `.json5` files that only use comments) currently land in
the error view ("Comments are not allowed in JSON"). 0.8 opens them like any JSON file, and every feature keeps
working: tree, table, search, JSONPath, value edits, structural edits, undo, save. Comments are kept in the file.

## Goals, non-goals

- Goals: `//` and `/* */` comments and trailing commas (`[1, 2,]`, `{"a": 1,}`), in `.json`, `.jsonc` and `.json5`
  files. Viewable, searchable and editable; edits change only their spot and leave comments elsewhere as they are.
  Plain JSON stays exactly as fast as today.
- Non-goals: the rest of JSON5 (single quotes, unquoted keys, hex, `Infinity`/`NaN`, `+1`, `.5`, multi-line strings):
  still the error view, which already explains single quotes and unquoted keys. Comments are not shown in the tree.
  JSONL lines with comments stay invalid lines.
- Anti-goals: an edit that drops or moves a comment it did not touch; Format, Minify or Sort Keys silently deleting
  comments; any slowdown on plain JSON.

## Approaches (picked: JSONC only, the scanner learns comments)

1. **JSONC only (picked by the owner).** Comments and trailing commas; full JSON5 later if ever.
2. JSON5 view-only (a JSON5 parser, edits refused) — slower parse, new dependency.
3. Full JSON5 editable — scanner, edits and search learn JSON5 syntax; about twice the work and risk.

How edits find their spot: the scanner (`core/scan.ts`) learns to skip comments and accept a trailing comma (no cost
per edit), rather than scanning a comment-free copy of the whole file before every edit (a full pass per edit).

## Design

- **Parse (worker, `core/parse.ts`).** `JSON.parse` first, unchanged. Only if it fails: blank out comments and
  trailing commas (replaced by spaces, line breaks kept, so offsets and line numbers stay the same) and parse that.
  Big integers keep their exact digits as today. If that fails too, the error view explains the error with comments
  and trailing commas allowed (so it points at the real problem).
- **Scanner (`core/scan.ts`).** Whitespace skipping also skips comments; container skipping skips comments (a `}` or
  `"` inside a comment is not code); a number ends at `/`; a member list may end with a comma.
- **Edits (`core/structure.ts`, `core/edit.ts`).** Value edit, delete, rename and add work on JSONC. A comment inside
  the removed member goes with it; comments outside it stay. Deleting from or adding to a container with a trailing
  comma leaves valid JSONC. Values typed by the user are still strict JSON.
- **Format, Minify, Sort Keys.** Refused on a file with comments or trailing commas: "This file has comments or
  trailing commas, which Format, Minify and Sort Keys would remove."
- **Opening.** `.jsonc` and `.json5` get the same "Open in JSON Scope" entries as `.json` (editor title, Explorer,
  Open File dialog, large-file prompt), opening as text by default like `.json`.
- **Error view.** Explains with comments and trailing commas allowed; JSON5 syntax keeps today's messages
  (single quotes, keys need double quotes).

## Tests

- Parse: comments of both kinds, comments containing `"`, `}`, `//`; trailing commas; strings containing `//` and
  `/*` are not comments; big integers in a JSONC file; line/column of a real error after a comment.
- Scanner/edits: every edit kind (value, delete first/middle/last/only member, rename, add) on JSONC texts with
  comments around and inside members and trailing commas; result parses as JSONC to the expected data, and every
  comment outside the touched member is still in the text. Round trip with undo is exact.
- Plain JSON: the existing perf tests unchanged (parse, locate the last item at 100 MB).
- Integration: open a `.jsonc` file, edit, undo, save keeps comments; Format refused with the message.

## Left to the builder

Exact blanking function shape; where a comment directly before or after a deleted member goes (rule above: inside
the member's span goes with it); README wording.
