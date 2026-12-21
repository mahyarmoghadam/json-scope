import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { GROUPS, SHORTCUTS, isTyping, keyText } from "../../src/webview/shortcuts";

test("the shortcuts come in three groups, in order: Navigate, Search, Edit", () => {
  expect(GROUPS).toEqual(["Navigate", "Search", "Edit"]);
  for (const g of GROUPS) expect(SHORTCUTS.filter((s) => s.group === g).length).toBeGreaterThan(0);
  expect(SHORTCUTS.every((s) => GROUPS.includes(s.group))).toBe(true);
});

test("Mod is Cmd on macOS and Ctrl elsewhere; a mac form wins on macOS", () => {
  expect(keyText({ keys: "Mod+F" }, false)).toBe("Ctrl+F");
  expect(keyText({ keys: "Mod+F" }, true)).toBe("Cmd+F");
  expect(keyText({ keys: "Ctrl+G" }, true)).toBe("Ctrl+G");
  expect(keyText({ keys: "Mod+Z / Mod+Y", mac: "Cmd+Z / Cmd+Shift+Z" }, true)).toBe("Cmd+Z / Cmd+Shift+Z");
  expect(keyText({ keys: "Mod+Z / Mod+Y", mac: "Cmd+Z / Cmd+Shift+Z" }, false)).toBe("Ctrl+Z / Ctrl+Y");
});

test("isTyping: inside an input, textarea, select or contenteditable", () => {
  const at = (hit: boolean) => ({ closest: (s: string) => (hit && /input/.test(s) && /textarea/.test(s) && /select/.test(s) && /contenteditable/.test(s) ? {} : null) });
  expect(isTyping(at(true) as unknown as EventTarget)).toBe(true);
  expect(isTyping(at(false) as unknown as EventTarget)).toBe(false);
  expect(isTyping(null)).toBe(false);
  expect(isTyping({} as EventTarget)).toBe(false); // window or document: no closest
});

test("every key in the README Keyboard table is in the help", () => {
  const readme = readFileSync("README.md", "utf8");
  const table = readme.slice(readme.indexOf("## Keyboard"), readme.indexOf("## Settings"));
  const help = SHORTCUTS.map((s) => keyText(s, false)).join(" ");
  const keys = [...table.matchAll(/^\| (.+?) \|/gm)].map((m) => m[1]).filter((k) => k !== "Key" && !k.startsWith("---"));
  expect(keys.length).toBeGreaterThan(15);
  for (const row of keys)
    for (const [, k] of row.matchAll(/`([^`]+)`/g)) if (!k.startsWith("Cmd")) expect(help, `README key ${k}`).toContain(k);
});

test("the help has the keys the handlers use", () => {
  const help = SHORTCUTS.map((s) => keyText(s, false)).join(" ");
  for (const k of ["?", "F3", "Shift+F3", "Ctrl+G", "*", "Insert", "Delete", "F2", "Ctrl+C", "Ctrl+Enter", "Ctrl+S", "Home", "PageDown"])
    expect(help).toContain(k);
});
