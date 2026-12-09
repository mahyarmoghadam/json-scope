import { beforeEach, expect, test } from "vitest";
import type { FromWebview } from "../../src/shared/protocol";
import { isSaveKey, isUndoRedoKey } from "../../src/webview/query";
import { onHost, panelEdit, saveEdit, setHost, type PanelEdit } from "../../src/webview/state";

const sent: FromWebview[] = [];
setHost((m) => sent.push(m));
const open = (text = '"x"'): PanelEdit =>
  (panelEdit.value = { path: ["s"], text, mode: "json", embedded: false, saving: false, error: null, cell: null });

beforeEach(() => { sent.length = 0; panelEdit.value = null; });

test("undo/redo leave an open editor and its text alone", () => {
  const e = open('"typed"');
  onHost({ t: "edited", path: ["other"], json: "1", undo: true });
  onHost({ t: "edited", path: ["s"], json: '"old"', undo: true });
  expect(panelEdit.value).toBe(e);
  expect(sent).toEqual([]);
});

test("an applied edit closes the editor and does not save", () => {
  open();
  saveEdit();
  expect(sent).toEqual([{ t: "edit", path: ["s"], json: '"x"' }]);
  onHost({ t: "edited", path: ["s"], json: '"x"' });
  expect(panelEdit.value).toBeNull();
  expect(sent).toHaveLength(1);
});

test("Ctrl+S in an open editor applies, then saves", () => {
  open();
  saveEdit(true);
  expect(sent).toEqual([{ t: "edit", path: ["s"], json: '"x"' }]);
  onHost({ t: "edited", path: ["s"], json: '"x"' });
  expect(sent).toEqual([{ t: "edit", path: ["s"], json: '"x"' }, { t: "save" }]);
});

test("Ctrl+S with invalid JSON neither applies nor saves", () => {
  open("{bad");
  saveEdit(true);
  expect(sent).toEqual([]);
  expect(panelEdit.value?.error).toMatch(/^Not valid JSON/);
});

test("an edit error cancels the pending save", () => {
  open();
  saveEdit(true);
  onHost({ t: "editError", message: "nope" });
  open();
  saveEdit();
  onHost({ t: "edited", path: ["s"], json: '"x"' });
  expect(sent.some((m) => m.t === "save")).toBe(false);
});

test("undo, redo and save keys are matched by key code, on any keyboard layout", () => {
  const k = (keyCode: number, key: string, mod: Partial<KeyboardEvent> = { ctrlKey: true }) =>
    ({ ctrlKey: false, metaKey: false, shiftKey: false, keyCode, key, ...mod }) as KeyboardEvent;
  expect(isUndoRedoKey(k(90, "z"))).toBe(true);
  expect(isUndoRedoKey(k(90, "я"))).toBe(true); // Russian layout
  expect(isUndoRedoKey(k(90, "ظ"))).toBe(true); // Persian layout
  expect(isUndoRedoKey(k(89, "y"))).toBe(true);
  expect(isUndoRedoKey(k(90, "Z", { metaKey: true, shiftKey: true }))).toBe(true);
  expect(isUndoRedoKey(k(90, "z", {}))).toBe(false); // no modifier
  expect(isUndoRedoKey(k(88, "x"))).toBe(false);
  expect(isSaveKey(k(83, "ы"))).toBe(true);
  expect(isSaveKey(k(83, "s", { metaKey: true }))).toBe(true);
  expect(isSaveKey(k(83, "s", {}))).toBe(false);
});
