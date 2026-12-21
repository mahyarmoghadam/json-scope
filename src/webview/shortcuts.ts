// The keys the view's handlers and keybindings use (Tree, Table, Results, ValuePanel, Toolbar, PathBar, package.json).
// Keep in step with them and with README's Keyboard table (a test checks the README side).

export const GROUPS = ["Navigate", "Search", "Edit"] as const;
export type Group = (typeof GROUPS)[number];

/** `keys`: "Mod" is Cmd on macOS and Ctrl elsewhere; `mac` replaces it on macOS where the keys differ. */
export interface Shortcut { group: Group; keys: string; mac?: string; action: string }

export const SHORTCUTS: Shortcut[] = [
  { group: "Navigate", keys: "↑ ↓", action: "Move the selection" },
  { group: "Navigate", keys: "← →", action: "Tree: collapse or go to the parent; expand or go to the first child" },
  { group: "Navigate", keys: "Enter", action: "Tree: expand or collapse. Results and table: show the row in the tree" },
  { group: "Navigate", keys: "*", action: "Expand the whole subtree" },
  { group: "Navigate", keys: "Home End PageUp PageDown", action: "Jump through the list" },
  { group: "Navigate", keys: "Ctrl+G", action: "Go to Path" },
  { group: "Navigate", keys: "Enter / Esc", action: "Path bar: edit the path and go there / cancel" },
  { group: "Navigate", keys: "Esc", action: "Tree: back to the search results" },
  { group: "Navigate", keys: "← → on a column edge", action: "Resize a table column" },
  { group: "Navigate", keys: "↑ ↓ on the value panel edge", action: "Resize the value panel" },
  { group: "Navigate", keys: "?", action: "Show these shortcuts" },
  { group: "Search", keys: "Mod+F", action: "Focus the search box" },
  { group: "Search", keys: "Enter", action: "Search box: run the query" },
  { group: "Search", keys: "Esc", action: "Search box: clear the query and return to the tree" },
  { group: "Search", keys: "F3 / Shift+F3", action: "Next / previous search match in the tree" },
  { group: "Edit", keys: "Mod+C", action: "Tree: copy the selected value" },
  { group: "Edit", keys: "Delete", action: "Delete the selected node (table: the row)" },
  { group: "Edit", keys: "F2", action: "Tree: rename the key. Table: edit the cell (or double-click it)" },
  { group: "Edit", keys: "Insert", action: "Add a property or item (on a value, to its parent; table: a row)" },
  { group: "Edit", keys: "Enter / Esc", action: "Cell editor: apply / cancel" },
  { group: "Edit", keys: "Arrows, then F2 or Enter", action: "Value panel table: move to a cell and edit it" },
  { group: "Edit", keys: "Mod+Enter / Esc", action: "Value panel editor: apply / cancel" },
  { group: "Edit", keys: "Mod+S", action: "Save the file (in an open editor, apply the edit first)" },
  { group: "Edit", keys: "Mod+Z / Mod+Y or Mod+Shift+Z", mac: "Cmd+Z / Cmd+Shift+Z", action: "Undo / redo an edit (in a text box, the typing)" },
];

export const keyText = (s: Pick<Shortcut, "keys" | "mac">, mac: boolean): string =>
  mac && s.mac ? s.mac : s.keys.replace(/Mod\+/g, mac ? "Cmd+" : "Ctrl+");

/** True when keys go to a text box, so a plain `?` is typing, not a shortcut. */
export const isTyping = (target: EventTarget | null): boolean =>
  !!(target as Element | null)?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])");
