import { batch } from "@preact/signals";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Place } from "../../src/core/places";
import type { TreeOp } from "../../src/core/ops";
import type { Seg } from "../../src/core/types";
import type { FromWebview, FromWorker, OpTarget, ToWorker } from "../../src/shared/protocol";
import { pathsOf } from "../../src/core/path";
import { isSaveKey, isUndoRedoKey } from "../../src/webview/query";
import {
  attachWorker, clearQuery, savePlaces, hitPaths, nextHit, queryMode, requestOp, rerun, revealHit, version,
  tableCache, error, hits, note, onHost, onWorkerMessage, panelEdit, resultSel, runQuery, saveEdit, searching, selected, setHost, stats, table, tableCol,
  tableFilters, tableSel, tableSort, tooLarge, view, goToTyped, helpOpen, exportCsv, toggleFlat, type PanelEdit,
} from "../../src/webview/state";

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

describe("a reload keeps the place", () => {
  const setUp = () => {
    stats.value = { bytes: 10, nodes: 5, parseMs: 1 };
    runQuery("ada");
    hits.value = { items: [], total: 0, capped: false };
    searching.value = false;
    view.value = "table";
    table.value = { path: ["users"], columns: ["a", "b"] };
    tableSort.value = { col: "a", dir: -1 };
    tableFilters.value = { a: ">1" };
    tableSel.value = 5;
    tableCol.value = "b";
    resultSel.value = 3;
    selected.value = 7;
    error.value = null;
    return open('"typed"');
  };
  const file = (keep?: true) => onHost({ t: "file", bytes: new Uint8Array(), kind: "json", defaultView: "auto", ...(keep ? { keep } : {}) });
  const kept = () => ({ view: view.value, table: table.value, sort: tableSort.value, filters: tableFilters.value, tableSel: tableSel.value, tableCol: tableCol.value, resultSel: resultSel.value, hits: hits.value });

  test("a keep-reload leaves the view alone", () => {
    const e = setUp(), before = kept();
    file(true);
    expect(kept()).toEqual(before);
    expect(panelEdit.value).toBe(e);
    expect(error.value).toBeNull();
    expect(note.value).toBe("The file changed on disk while you were editing. Applying puts your value into the new content.");
  });

  test("after the keep-reload loads: selection from the worker, table state kept, search runs again", () => {
    setUp();
    const before = kept();
    file(true);
    onWorkerMessage({ t: "loaded", keep: true, stats: { bytes: 11, nodes: 6, parseMs: 1 }, total: 9, tabularRoot: true, focus: 4 });
    expect(selected.value).toBe(4);
    expect(view.value).toBe("table"); // defaultView is not applied again
    expect(searching.value).toBe(true); // the query re-runs
    onWorkerMessage({ t: "tableMeta", path: ["users"], columns: ["a", "b", "c"], count: 12, keep: true }); // the worker echoes the request's keep
    expect(table.value).toEqual({ path: ["users"], columns: ["a", "b", "c"] });
    expect({ ...kept(), table: before.table }).toEqual(before);
  });

  test("two keep-reloads in flight, the first invalid: the second clears the error and keeps the view", () => {
    setUp();
    file(true);
    file(true);
    onWorkerMessage({ t: "parseError", error: { message: "x", line: 1, column: 1, offset: 0, context: [] } as never, stats: { bytes: 3, nodes: 0, parseMs: 1 } });
    onWorkerMessage({ t: "loaded", keep: true, stats: { bytes: 11, nodes: 6, parseMs: 1 }, total: 9, tabularRoot: true, focus: 4 });
    expect(error.value).toBeNull();
    expect(view.value).toBe("table");
    expect(selected.value).toBe(4);
  });

  test("a reloaded table that is no longer a table does not leave the next table half-kept", () => {
    setUp();
    file(true);
    onWorkerMessage({ t: "loaded", keep: true, stats: { bytes: 11, nodes: 6, parseMs: 1 }, total: 9, tabularRoot: false });
    onWorkerMessage({ t: "tableMeta", path: ["users"], columns: [], count: 0 });
    expect(view.value).toBe("tree");
    onWorkerMessage({ t: "tableMeta", path: ["other"], columns: ["x"], count: 2 });
    expect(view.value).toBe("table");
    expect(tableSort.value).toBeNull();
    expect(tableFilters.value).toEqual({});
  });

  test("a reload under the size limit clears the too-large view", () => {
    setUp();
    tooLarge.value = 600 * 1024 * 1024;
    file(true);
    expect(tooLarge.value).toBeNull();
  });

  test("a reload without keep resets (Revert)", () => {
    setUp();
    file();
    expect(view.value).toBe("tree");
    expect(table.value).toBeNull();
    expect(hits.value).toBeNull();
    expect(panelEdit.value).toBeNull();
  });
});

describe("structural operations", () => {
  const toW: ToWorker[] = [];
  attachWorker({ postMessage: (m: ToWorker) => toW.push(m) } as unknown as Worker);
  const ops = () => sent.filter((m) => m.t === "op");
  const target: OpTarget = { path: ["a", 1], type: "number", key: 1 };
  const remove = (path: Seg[], id = 1): TreeOp => ({ k: "remove", path, id });
  const edited = (op: TreeOp, undo?: true) => onHost({ t: "edited", path: [], json: "", op, ...(undo ? { undo } : {}) });
  beforeEach(() => { onHost({ t: "opDone" }); sent.length = 0; toW.length = 0; });

  test("one operation at a time", () => {
    requestOp("delete", target);
    requestOp("delete", target);
    expect(ops()).toEqual([{ t: "op", op: "delete", target }]);
    edited(remove(["a", 1]));
    requestOp("delete", target);
    expect(ops()).toHaveLength(1); // the worker has not applied it yet
    onWorkerMessage({ t: "changed", total: 3, focus: 1 }); // a toggle's answer, still not the operation's
    requestOp("delete", target);
    expect(ops()).toHaveLength(1);
    onWorkerMessage({ t: "changed", total: 3, focus: 1, applied: true });
    requestOp("delete", target);
    expect(ops()).toHaveLength(2);
    onHost({ t: "opDone" }); // cancelled or refused
    requestOp("delete", target);
    expect(ops()).toHaveLength(3);
  });

  test("a stale menu request is ignored", () => {
    const ctx = { webviewSection: "row", path: ["a", 1] as Seg[], nodeType: "number", member: false, top: false, canDelete: true, rootType: "object" } as const;
    onHost({ t: "opRequest", op: "delete", ctx: { ...ctx, v: version.value - 1 } });
    expect(ops()).toEqual([]);
    onHost({ t: "opRequest", op: "delete", ctx: { ...ctx, v: version.value } });
    expect(ops()).toEqual([{ t: "op", op: "delete", target: { path: ["a", 1], type: "number", key: 1 } }]);
  });

  test("the menu's Add at Top Level and Add Row aim at the root and the table", () => {
    onHost({ t: "opRequest", op: "addTop", ctx: { webviewSection: "row", path: ["a"], nodeType: "string", member: true, top: true, canDelete: true, rootType: "object", v: version.value } });
    onHost({ t: "opDone" });
    onHost({ t: "opRequest", op: "addRow", ctx: { webviewSection: "row", path: ["users", 4], nodeType: "object", member: false, top: false, canDelete: true, rootType: "object", cols: ["id"], v: version.value } });
    expect(ops()).toEqual([
      { t: "op", op: "addTop", target: { path: [], type: "object", key: null } },
      { t: "op", op: "addRow", target: { path: ["users"], type: "array", key: "users", cols: ["id"] } },
    ]);
  });

  test("edited with op goes to the worker as apply", () => {
    const op = remove(["x"]);
    edited(op);
    expect(toW).toContainEqual({ t: "apply", op });
    expect(toW.some((m) => m.t === "edit")).toBe(false);
  });

  test("editor under a removed node closes; a shifted one follows its node", () => {
    panelEdit.value = { path: ["a", 1], text: "1", mode: "json", embedded: false, saving: false, error: null, cell: null };
    edited(remove(["a", 0]));
    expect(panelEdit.value?.path).toEqual(["a", 0]);
    edited({ k: "rename", parent: [], from: "a", to: "b" }, true);
    expect(panelEdit.value?.path).toEqual(["b", 0]);
    edited(remove(["b", 0]));
    expect(panelEdit.value).toBeNull();
    expect(note.value).toBe("The value you were editing was deleted.");
  });

  test("jsonpath results re-run after an op only when shown", () => {
    queryMode.value = "jsonpath";
    runQuery("$.a[*]");
    onWorkerMessage({ t: "results", req: (toW[toW.length - 1] as { req: number }).req, hits: { items: [], total: 0, capped: false } });
    toW.length = 0;
    edited(remove(["a", 0]));
    expect(toW.filter((m) => m.t === "query")).toHaveLength(1);
    view.value = "tree";
    toW.length = 0;
    edited(remove(["a", 0]));
    expect(toW.filter((m) => m.t === "query")).toHaveLength(0);
    view.value = "results";
    expect(toW.filter((m) => m.t === "query")).toHaveLength(1);
    queryMode.value = "search";
    clearQuery();
  });

  test("text search hits updated by the worker keep the selected result", () => {
    runQuery("ada");
    onWorkerMessage({ t: "results", req: (toW[toW.length - 1] as { req: number }).req, hits: { items: [], total: 0, capped: false } });
    rerun.keepSelection = false;
    edited(remove(["a", 0]));
    expect(rerun.keepSelection).toBe(true);
    expect(toW.filter((m) => m.t === "query")).toHaveLength(1); // only runQuery's: the worker updates text hits itself
    clearQuery();
  });

  test("after an operation the table's rows are read again before the next one can use them", () => {
    tableCache.value = new Map([[0, { cells: ["r3"], types: ["string"], source: 3 }], [1, { cells: ["r1"], types: ["string"], source: 1 }]]);
    onWorkerMessage({ t: "changed", total: 3, tableFocus: 1, applied: true });
    expect(tableCache.value.size).toBe(0); // a quick second Delete finds no row (no stale path) until tableRows comes
  });

  test("a failed apply, or a new file, releases the gate", () => {
    requestOp("delete", target);
    onHost({ t: "file", bytes: new Uint8Array(), kind: "json", defaultView: "auto" });
    requestOp("delete", target);
    expect(ops()).toHaveLength(2);
  });

  test("table focus and hidden note", () => {
    onWorkerMessage({ t: "changed", total: 3, tableFocus: 7, applied: true });
    expect(tableSel.value).toBe(7);
    onWorkerMessage({ t: "changed", total: 3, hidden: true, applied: true });
    expect(note.value).toBe("The new row is hidden by a filter.");
  });

  test("a table that changed path or columns keeps its sort and filters", () => {
    table.value = { path: ["users"], columns: ["a"] };
    tableSort.value = { col: "a", dir: 1 };
    tableFilters.value = { a: "x" };
    view.value = "table";
    onWorkerMessage({ t: "tableMeta", path: ["people"], columns: ["a", "b"], count: 3, keep: true });
    expect(table.value).toEqual({ path: ["people"], columns: ["a", "b"] });
    expect(tableSort.value).toEqual({ col: "a", dir: 1 });
    expect(tableFilters.value).toEqual({ a: "x" });
  });
});

describe("F3 / Shift+F3", () => {
  const toW: ToWorker[] = [];
  const hit = (k: string) => ({ path: [k], pathText: `$.${k}`, key: k, snippet: "1", type: "number" as const });
  const search = (keys: string[], total = keys.length) => {
    runQuery("q");
    const req = (toW.filter((m) => m.t === "query").pop() as { req: number }).req;
    onWorkerMessage({ t: "results", req, hits: { items: keys.map(hit), total, capped: total > keys.length } });
    toW.length = 0;
    return req;
  };
  const revealed = () => toW.filter((m) => m.t === "reveal").map((m) => (m as { path: Seg[] }).path[0]);
  beforeEach(() => { attachWorker({ postMessage: (m: ToWorker) => toW.push(m) } as unknown as Worker); clearQuery(); toW.length = 0; note.value = null; });

  test("F3 goes through the matches in order and wraps; the list selection follows", () => {
    search(["a", "b", "c"]);
    for (let i = 0; i < 4; i++) nextHit(1);
    expect(revealed()).toEqual(["a", "b", "c", "a"]);
    expect(resultSel.value).toBe(0);
    expect(view.value).toBe("tree");
    expect(note.value).toBe("Match 1 of 3");
  });

  test("Shift+F3 after a new search goes to the last match, then back", () => {
    search(["a", "b", "c"]);
    nextHit(-1);
    nextHit(-1);
    expect(revealed()).toEqual(["c", "b"]);
    expect(note.value).toBe("Match 2 of 3");
  });

  test("a result opened from the list is where F3 continues", () => {
    search(["a", "b", "c"]);
    revealHit(1);
    nextHit(1);
    expect(revealed()).toEqual(["b", "c"]);
  });

  test("a capped list says how many were found", () => {
    search(["a", "b", "c"], 10);
    nextHit(1);
    expect(note.value).toBe("Match 1 of the first 3 (10 found)");
  });

  test("no results: a note, nothing revealed", () => {
    nextHit(1);
    expect(revealed()).toEqual([]);
    expect(note.value).toBe("No search results. Search first (Ctrl+F).");
    search([]);
    nextHit(-1);
    expect(revealed()).toEqual([]);
  });

  test("fewer hits after a change: the cursor stays in range", () => {
    const req = search(["a", "b", "c"]);
    revealHit(2);
    // The worker's update after a structural change: same query, fewer hits.
    onWorkerMessage({ t: "results", req, hits: { items: ["a"].map(hit), total: 1, capped: false } });
    toW.length = 0;
    nextHit(1);
    expect(revealed()).toEqual(["a"]);
  });

  const arr = (n: number) => Array.from({ length: n }, (_, i) => ({ path: ["arr", i] as Seg[], pathText: `$.arr[${i}]`, key: i, snippet: "1", type: "number" as const }));
  const searchArr = (n: number) => {
    runQuery("q");
    const req = (toW.filter((m) => m.t === "query").pop() as { req: number }).req;
    onWorkerMessage({ t: "results", req, hits: { items: arr(n), total: n, capped: false } });
    toW.length = 0;
    return req;
  };
  const removed = (i: number) => onHost({ t: "edited", path: [], json: "", op: { k: "remove", path: ["arr", i], id: 1 } });
  const paths = () => toW.filter((m) => m.t === "reveal").map((m) => JSON.stringify((m as { path: Seg[] }).path));

  test("F3, delete that match, F3: the next one, none skipped", () => {
    const req = searchArr(3);
    nextHit(1); // arr[0]
    removed(0);
    onWorkerMessage({ t: "results", req, hits: { items: arr(2), total: 2, capped: false } }); // the old [1], [2]
    toW.length = 0;
    nextHit(1);
    expect(paths()).toEqual(['["arr",0]']); // the old [1]
  });

  test("a match deleted before the current one: F3 goes on from the current one", () => {
    const req = searchArr(4);
    revealHit(2); // arr[2]
    removed(0);
    onWorkerMessage({ t: "results", req, hits: { items: arr(3), total: 3, capped: false } }); // the old [1], [2], [3]
    toW.length = 0;
    nextHit(1);
    expect(paths()).toEqual(['["arr",2]']); // the old [3]
  });

  test("JSONPath matches out of date after a change: no marks, F3 runs the query again first", () => {
    queryMode.value = "jsonpath";
    searchArr(2);
    view.value = "tree";
    removed(0);
    expect(hitPaths.value.size).toBe(0);
    toW.length = 0;
    nextHit(1);
    expect(toW.filter((m) => m.t === "query")).toHaveLength(1);
    expect(paths()).toEqual([]);
    queryMode.value = "search";
  });

  test("the host's Next Match and Previous Match commands", () => {
    search(["a", "b"]);
    onHost({ t: "command", name: "nextMatch" });
    onHost({ t: "command", name: "previousMatch" });
    expect(revealed()).toEqual(["a", "b"]);
  });

  test("hitPaths holds the listed paths until the search is cleared", () => {
    search(["a", "b"]);
    expect(hitPaths.value.has(JSON.stringify(["b"]))).toBe(true);
    clearQuery();
    expect(hitPaths.value.size).toBe(0);
  });
});

describe("Go to Path", () => {
  const toW: ToWorker[] = [];
  beforeEach(() => { attachWorker({ postMessage: (m: ToWorker) => toW.push(m) } as unknown as Worker); toW.length = 0; note.value = null; });

  test("the host's goTo shows the tree and asks the worker", () => {
    view.value = "results";
    onHost({ t: "goTo", paths: [["a", 1]] });
    expect(view.value).toBe("tree");
    expect(toW).toEqual([{ t: "goTo", paths: [["a", 1]] }]);
  });

  test("a note from the worker is shown", () => {
    onWorkerMessage({ t: "changed", total: 3, focus: 0, note: 'No "x" in $' });
    expect(note.value).toBe('No "x" in $');
  });
});

describe("remember the place", () => {
  const toW: ToWorker[] = [];
  const stats1 = { bytes: 11, nodes: 6, parseMs: 1 };
  beforeEach(() => {
    attachWorker({ postMessage: (m: ToWorker) => toW.push(m) } as unknown as Worker);
    toW.length = 0;
    batch(() => { stats.value = null; view.value = "tree"; table.value = null; selected.value = 0; });
  });
  const places = () => toW.filter((m) => m.t === "place");
  const first = (place: Place) => onHost({ t: "file", bytes: new Uint8Array(), kind: "json", defaultView: "auto", place });

  test("a file opened again: the worker loads it with the place; its focus is selected; a remembered Tree wins over auto", () => {
    first({ open: [["users"]], sel: ["users", 2], view: "tree" });
    expect(toW[0]).toMatchObject({ t: "load", place: { open: [["users"]], sel: ["users", 2] } });
    expect(toW[0]).not.toHaveProperty("keep");
    toW.length = 0;
    onWorkerMessage({ t: "loaded", stats: stats1, total: 9, tabularRoot: true, focus: 3 });
    expect(selected.value).toBe(3);
    expect(toW.some((m) => m.t === "table")).toBe(false);
    expect(view.value).toBe("tree");
  });

  test("a remembered Table opens the same list", () => {
    first({ open: [], sel: null, view: "table", table: ["users"] });
    toW.length = 0;
    onWorkerMessage({ t: "loaded", stats: stats1, total: 9, tabularRoot: false });
    expect(toW.filter((m) => m.t === "table")).toEqual([{ t: "table", path: ["users"] }]); // (the breadcrumbs ask for ancestors too)
  });

  test("savePlaces asks the worker 500 ms after the last change, once", () => {
    vi.useFakeTimers();
    const stop = savePlaces();
    try {
      stats.value = stats1;
      vi.advanceTimersByTime(500);
      toW.length = 0;
      selected.value = 2;
      vi.advanceTimersByTime(300);
      selected.value = 4;
      vi.advanceTimersByTime(499);
      expect(places()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(places()).toEqual([{ t: "place", selected: 4 }]);
    } finally { stop(); vi.useRealTimers(); }
  });

  test("savePlaces sends nothing before a file has loaded", () => {
    vi.useFakeTimers();
    const stop = savePlaces();
    try {
      selected.value = 5;
      vi.advanceTimersByTime(1000);
      expect(places()).toEqual([]);
    } finally { stop(); vi.useRealTimers(); }
  });

  test("the worker's place goes to the host with the view; the table path only in Table view", () => {
    const answer: FromWorker = { t: "place", open: [["users"]], sel: ["users", 1] };
    onWorkerMessage(answer);
    expect(sent.at(-1)).toEqual({ t: "place", place: { open: [["users"]], sel: ["users", 1], view: "tree" } });
    batch(() => { table.value = { path: ["users"], columns: ["a"] }; view.value = "table"; });
    onWorkerMessage(answer);
    expect(sent.at(-1)).toEqual({ t: "place", place: { open: [["users"]], sel: ["users", 1], view: "table", table: ["users"] } });
    // Results shown over the table: the table is what comes back.
    view.value = "results";
    onWorkerMessage(answer);
    expect(sent.at(-1)).toEqual({ t: "place", place: { open: [["users"]], sel: ["users", 1], view: "table", table: ["users"] } });
    // ... and over the tree: the tree (the table opened earlier is not what was shown).
    view.value = "tree";
    view.value = "results";
    onWorkerMessage(answer);
    expect(sent.at(-1)).toEqual({ t: "place", place: { open: [["users"]], sel: ["users", 1], view: "tree" } });
  });

  const parseError = () => onWorkerMessage({ t: "parseError", error: { message: "x", line: 1, column: 1, offset: 0, context: [] } as never, stats: { bytes: 3, nodes: 0, parseMs: 1 } });
  const changedOnDisk = () => onHost({ t: "file", bytes: new Uint8Array(), kind: "json", defaultView: "auto", keep: true });

  test("a file that failed to parse keeps the place: the reload once it is fixed restores it", () => {
    first({ open: [["users"]], sel: ["users", 2], view: "table", table: ["users"] });
    parseError();
    toW.length = 0;
    changedOnDisk();
    expect(toW[0]).toMatchObject({ t: "load", place: { open: [["users"]], sel: ["users", 2] } });
    toW.length = 0;
    onWorkerMessage({ t: "loaded", keep: true, stats: stats1, total: 9, tabularRoot: false, focus: 3 });
    expect(selected.value).toBe(3);
    expect(toW.filter((m) => m.t === "table")).toEqual([{ t: "table", path: ["users"] }]);
  });

  test("a disk change before the first load answers: both loads carry the place; a remembered Tree stays", () => {
    first({ open: [["users"]], sel: ["users", 2], view: "tree" });
    changedOnDisk();
    const place = { open: [["users"]], sel: ["users", 2] };
    expect(toW.filter((m) => m.t === "load")).toMatchObject([{ place }, { place }]);
    toW.length = 0;
    onWorkerMessage({ t: "loaded", stats: stats1, total: 9, tabularRoot: true, focus: 3 });
    onWorkerMessage({ t: "loaded", stats: stats1, total: 9, tabularRoot: true, focus: 3 });
    expect(selected.value).toBe(3);
    expect(toW.some((m) => m.t === "table")).toBe(false);
  });

  test("a fresh load without a focus selects the first row", () => {
    selected.value = 5;
    onHost({ t: "file", bytes: new Uint8Array(), kind: "json", defaultView: "tree" });
    onWorkerMessage({ t: "loaded", stats: stats1, total: 9, tabularRoot: false });
    expect(selected.value).toBe(0);
  });
});

describe("path bar and shortcut help", () => {
  const toW: ToWorker[] = [];
  beforeEach(() => {
    attachWorker({ postMessage: (m: ToWorker) => toW.push(m) } as unknown as Worker);
    toW.length = 0;
    view.value = "table";
    helpOpen.value = false;
  });

  test("a typed path goes there as Ctrl+G does: the tree, with the readings of pathsOf", () => {
    expect(goToTyped(" $.orders[3].customer ")).toBeNull();
    expect(view.value).toBe("tree");
    expect(toW).toEqual([{ t: "goTo", paths: [["orders", 3, "customer"]] }]);
    toW.length = 0;
    expect(goToTyped("data.x")).toBeNull();
    expect(toW).toEqual([{ t: "goTo", paths: [["x"], ["data", "x"]] }]);
  });

  test("an invalid path returns Ctrl+G's message and goes nowhere", () => {
    const p = pathsOf("$..x");
    expect(goToTyped("$..x")).toBe(Array.isArray(p) ? "valid?" : p.error);
    expect(toW).toEqual([]);
    expect(view.value).toBe("table");
  });

  test("the Keyboard Shortcuts command opens the help", () => {
    onHost({ t: "command", name: "shortcuts" });
    expect(helpOpen.value).toBe(true);
  });
});

describe("export CSV", () => {
  const toW: ToWorker[] = [];
  beforeEach(() => {
    attachWorker({ postMessage: (m: ToWorker) => toW.push(m) } as unknown as Worker);
    toW.length = 0;
    sent.length = 0;
    note.value = null;
  });

  test("from the table: the worker gets the sort and filters the table shows; its CSV goes to the host", () => {
    batch(() => {
      view.value = "table";
      table.value = { path: ["list"], columns: ["n", "v"] };
      tableSort.value = { col: "v", dir: -1 };
      tableFilters.value = { v: "<5" };
    });
    onHost({ t: "command", name: "exportCsv" });
    expect(toW).toEqual([{ t: "exportCsv", sort: { col: "v", dir: -1 }, filters: { v: "<5" } }]);
    expect(note.value).toBe("Preparing CSV…");
    const bytes = new Uint8Array([1, 2]);
    onWorkerMessage({ t: "csv", bytes, rows: 3 });
    expect(sent).toEqual([{ t: "exportCsv", bytes, rows: 3, path: ["list"] }]);
    expect(note.value).toBeNull();
  });

  test("one export at a time; the reply goes to the table it was asked for; an error ends it too", () => {
    batch(() => { view.value = "table"; table.value = { path: ["a"], columns: ["n"] }; tableSort.value = null; tableFilters.value = {}; });
    exportCsv();
    exportCsv(); // a double click
    expect(toW.filter((m) => m.t === "exportCsv")).toHaveLength(1);
    table.value = { path: ["b"], columns: ["n"] }; // switched tables meanwhile
    const bytes = new Uint8Array([1]);
    onWorkerMessage({ t: "csv", bytes, rows: 1 });
    expect(sent).toEqual([{ t: "exportCsv", bytes, rows: 1, path: ["a"] }]);
    exportCsv();
    onWorkerMessage({ t: "csvError", message: "The table is not ready yet. Try again." });
    expect(note.value).toBe("The table is not ready yet. Try again.");
    exportCsv(); // free again
    expect(toW.filter((m) => m.t === "exportCsv")).toHaveLength(3);
  });

  test("not in the table: a note, nothing exported", () => {
    batch(() => { view.value = "tree"; table.value = { path: [], columns: ["a"] }; });
    exportCsv();
    expect(toW).toEqual([]);
    expect(note.value).toBe("Show a table to export it as CSV.");
  });
});

describe("flatten toggle", () => {
  const toW: ToWorker[] = [];
  const N = "\u0000";
  beforeEach(() => {
    attachWorker({ postMessage: (m: ToWorker) => toW.push(m) } as unknown as Worker);
    toW.length = 0;
    sent.length = 0;
  });

  test("flips the table's flat; keeps the selection and the sort and filters whose columns are still there", () => {
    onWorkerMessage({ t: "tableMeta", path: ["p"], columns: ["id", "c", "x"], count: 3 });
    batch(() => { tableSort.value = { col: "id", dir: -1 }; tableFilters.value = { id: ">1", c: "Ann", x: "1" }; tableSel.value = 2; });
    toggleFlat();
    expect(toW).toEqual([{ t: "table", path: ["p"], flat: true, keep: true }]);
    onWorkerMessage({ t: "tableMeta", path: ["p"], columns: ["id", `${N}c${N}name`, "x"], count: 3, keep: true, flat: true });
    expect(table.value).toEqual({ path: ["p"], columns: ["id", `${N}c${N}name`, "x"], flat: true });
    expect(tableSort.value).toEqual({ col: "id", dir: -1 });
    expect(tableFilters.value).toEqual({ id: ">1", x: "1" }); // "c" is gone: no input shows its filter any more
    expect(tableSel.value).toBe(2);
    toW.length = 0;
    toggleFlat();
    expect(toW).toEqual([{ t: "table", path: ["p"], flat: false, keep: true }]);
  });

  test("a sort on a column that is gone is dropped", () => {
    onWorkerMessage({ t: "tableMeta", path: ["p"], columns: ["id", `${N}c${N}name`], count: 1, flat: true });
    tableSort.value = { col: `${N}c${N}name`, dir: 1 };
    toggleFlat();
    onWorkerMessage({ t: "tableMeta", path: ["p"], columns: ["id", "c"], count: 1, keep: true });
    expect(tableSort.value).toBeNull();
    expect(table.value?.flat).toBeUndefined();
  });

  test("a second click while the first is on its way does nothing; the answer keeps the sort", () => {
    onWorkerMessage({ t: "tableMeta", path: ["p"], columns: ["id"], count: 3 });
    tableSort.value = { col: "id", dir: 1 };
    toggleFlat();
    toggleFlat();
    expect(toW.filter((m) => m.t === "table")).toEqual([{ t: "table", path: ["p"], flat: true, keep: true }]);
    onWorkerMessage({ t: "tableMeta", path: ["p"], columns: ["id"], count: 3, keep: true, flat: true });
    expect(tableSort.value).toEqual({ col: "id", dir: 1 });
    toggleFlat();
    expect(toW.filter((m) => m.t === "table")).toHaveLength(2); // answered: the button works again
  });

  test("a disk reload while the toggle is on its way asks for the table as toggled", () => {
    onWorkerMessage({ t: "tableMeta", path: ["p"], columns: ["id"], count: 3 });
    toggleFlat();
    onHost({ t: "file", bytes: new Uint8Array(), kind: "json", defaultView: "auto", keep: true });
    onWorkerMessage({ t: "loaded", keep: true, stats: { bytes: 1, nodes: 1, parseMs: 1 }, total: 3, tabularRoot: true });
    expect(toW.filter((m) => m.t === "table").at(-1)).toEqual({ t: "table", path: ["p"], flat: true, keep: true });
  });

  test("remembered with the place, and restored with it", () => {
    batch(() => { view.value = "table"; });
    onWorkerMessage({ t: "tableMeta", path: ["p"], columns: ["id"], count: 1, flat: true });
    onWorkerMessage({ t: "place", open: [], sel: null });
    expect(sent).toContainEqual({ t: "place", place: { open: [], sel: null, view: "table", table: ["p"], flat: true } });
    batch(() => { stats.value = null; table.value = null; view.value = "tree"; });
    onHost({ t: "file", bytes: new Uint8Array(), kind: "json", defaultView: "auto", place: { open: [], sel: null, view: "table", table: ["p"], flat: true } });
    onWorkerMessage({ t: "loaded", stats: { bytes: 1, nodes: 1, parseMs: 1 }, total: 1, tabularRoot: false });
    expect(toW).toContainEqual({ t: "table", path: ["p"], flat: true });
  });
});
