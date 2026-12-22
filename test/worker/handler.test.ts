import { describe, expect, test } from "vitest";
import { createHandler } from "../../src/worker/handler";
import type { FromWorker, ToWorker } from "../../src/shared/protocol";

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const doc = { team: { users: [{ name: "A", n: 1 }, { name: "B", n: 2 }] }, s: "x" };

function setup(text = JSON.stringify(doc), kind: "json" | "jsonl" = "json") {
  const out: FromWorker[] = [];
  const h = createHandler((m) => out.push(m));
  h({ t: "load", bytes: enc(text), kind });
  const send = (m: ToWorker) => { out.length = 0; h(m); return out; };
  return { out, send };
}

test("load, rows, toggle, copy", () => {
  const { out, send } = setup();
  expect(out[0]).toMatchObject({ t: "loaded", total: 2, tabularRoot: false });
  expect((send({ t: "rows", req: 1, start: 0, end: 10 })[0] as any).rows).toHaveLength(2);
  expect(send({ t: "toggle", index: 0, expand: true })[0]).toMatchObject({ t: "changed", total: 3 });
  expect(send({ t: "copy", index: 0, what: "path" })[0]).toEqual({ t: "copyText", text: "$.team" });
  expect(send({ t: "copy", index: 0, what: "key" })[0]).toEqual({ t: "copyText", text: "team" });
  expect(send({ t: "reveal", path: ["team", "users"] })[0]).toMatchObject({ t: "changed", focus: 1 });
  expect(send({ t: "reveal", path: ["nope"] })[0]).toEqual({ t: "changed", total: 3 });
});

test("copy by path (search results) and by path + column (table cells)", () => {
  const { send } = setup();
  const users = ["team", "users"];
  expect(send({ t: "copy", path: [...users, 1], what: "path" })[0]).toEqual({ t: "copyText", text: "$.team.users[1]" });
  expect(send({ t: "copy", path: [...users, 1], what: "key" })[0]).toEqual({ t: "copyText", text: "1" });
  expect(send({ t: "copy", path: [...users, 1], what: "value" })[0]).toEqual({ t: "copyText", text: '{\n  "name": "B",\n  "n": 2\n}' });
  expect(send({ t: "copy", path: [...users, 1], col: "name", what: "path" })[0]).toEqual({ t: "copyText", text: "$.team.users[1].name" });
  expect(send({ t: "copy", path: [...users, 1], col: "name", what: "jspath" })[0]).toEqual({ t: "copyText", text: "data.team.users[1].name" });
  expect(send({ t: "copy", path: [...users, 1], col: "name", what: "key" })[0]).toEqual({ t: "copyText", text: "name" });
  expect(send({ t: "copy", path: [...users, 1], col: "n", what: "value" })[0]).toEqual({ t: "copyText", text: "2" });
  // The table's synthetic "value" column on a primitive element is the element itself.
  expect(send({ t: "copy", path: ["s"], col: "value", what: "value" })[0]).toEqual({ t: "copyText", text: "x" });
});

test("value (panel) and open (editor tab)", () => {
  const { send } = setup(JSON.stringify({ s: "a\nb", o: { k: [1] }, j: '{"x":1}' }));
  expect(send({ t: "value", req: 7, index: 0 })[0]).toMatchObject({ t: "value", req: 7, path: ["s"], shown: { type: "string", text: "a\nb", length: 3, embedded: false } });
  expect(send({ t: "value", req: 8, path: ["o"] })[0]).toMatchObject({ req: 8, shown: { type: "object", text: '{\n  "k": [\n    1\n  ]\n}' } });
  expect(send({ t: "value", req: 9, path: ["o"], col: "nope" })).toEqual([{ t: "value", req: 9, path: ["o", "nope"], shown: null }]);
  expect(send({ t: "open", index: 0 })).toEqual([{ t: "openText", text: "a\nb", json: false }]);
  expect(send({ t: "open", path: ["j"] })).toEqual([{ t: "openText", text: '{\n  "x": 1\n}', json: true }]);
  expect(send({ t: "open", path: ["nope"] })).toEqual([{ t: "warn", message: "Nothing to open here." }]);
});

test("edit puts the new value in the tree, keeps it expanded, and the table reads it", () => {
  const { send } = setup();
  send({ t: "toggle", index: 0, expand: true }); // team
  send({ t: "toggle", index: 1, expand: true }); // users: rows 2, 3
  // users[1] is collapsed: it stays collapsed (no row to focus), and shows the new value once expanded.
  expect(send({ t: "edit", path: ["team", "users", 1, "name"], json: '"Bea"' })).toEqual([{ t: "changed", total: 5 }]);
  expect(send({ t: "value", req: 1, path: ["team", "users", 1, "name"] })[0]).toMatchObject({ shown: { text: "Bea" } });
  send({ t: "toggle", index: 3, expand: true });
  expect((send({ t: "rows", req: 1, start: 4, end: 5 })[0] as Extract<FromWorker, { t: "rows" }>).rows[0]).toMatchObject({ key: "name", preview: '"Bea"' });
  expect(send({ t: "edit", path: ["team", "users", 1, "name"], json: '"Cy"' })[0]).toMatchObject({ t: "changed", total: 7, focus: 4 });
  send({ t: "toggle", index: 3, expand: false });
  // An expanded container stays expanded with its new children.
  expect(send({ t: "edit", path: ["team", "users"], json: '[{"name":"Z","n":123456789012345678901}]' })[0]).toMatchObject({ t: "changed", total: 4, focus: 1 });
  const rows = (send({ t: "rows", req: 2, start: 0, end: 10 })[0] as Extract<FromWorker, { t: "rows" }>).rows;
  expect(rows.map((r) => [r.key, r.preview])).toEqual([["team", ""], ["users", ""], [0, "Z"], ["s", '"x"']]);
  expect(send({ t: "copy", path: ["team", "users", 0, "n"], what: "value" })[0]).toEqual({ t: "copyText", text: "123456789012345678901" });
  send({ t: "table", path: ["team", "users"] });
  send({ t: "edit", path: ["team", "users"], json: '[{"name":"Y"},{"name":"X"}]' });
  expect(send({ t: "tableRows", req: 3, start: 0, end: 10, sort: null, filters: {} })[0]).toMatchObject({ count: 2, cells: [["Y", ""], ["X", ""]] });
  // The root itself.
  expect(send({ t: "edit", path: [], json: "[1,2,3]" })[0]).toEqual({ t: "changed", total: 3 });
});

test("edit fixes an invalid JSONL line", () => {
  const { send } = setup('{"a":1}\n{oops\n', "jsonl");
  expect(send({ t: "value", req: 1, index: 1 })[0]).toMatchObject({ shown: { type: "invalid", text: "{oops" } });
  send({ t: "edit", path: [1], json: '{"a":2}' });
  expect(send({ t: "value", req: 2, index: 1 })[0]).toMatchObject({ shown: { type: "object", text: '{\n  "a": 2\n}' } });
});

test("edit with line restores an invalid JSONL line", () => {
  const { send } = setup('{"a":1}\n{oops\n', "jsonl");
  send({ t: "edit", path: [1], json: '{"a":2}' });
  // Undoing the fix: the old line text comes back with its file line number.
  const out = send({ t: "edit", path: [1], json: "{oops", line: 2 });
  expect(out.some((m) => m.t === "warn")).toBe(false);
  const rows = (send({ t: "rows", req: 1, start: 0, end: 10 })[0] as Extract<FromWorker, { t: "rows" }>).rows;
  expect(rows[1]).toMatchObject({ type: "invalid", key: 2 });
  expect(rows[1].preview).toContain("{oops");
});

test("a value too long for the panel comes whole for editing", () => {
  const items = Array.from({ length: 2000 }, (_, i) => ({ id: i, name: "x".repeat(60) })); // ~190,000 chars, like a big row
  const { send } = setup(JSON.stringify({ row: { items } }));
  const shown = (m: FromWorker[]) => (m[0] as Extract<FromWorker, { t: "value" }>).shown!;
  const view = shown(send({ t: "value", req: 1, path: ["row"] }));
  expect([view.truncated, view.text.length]).toEqual([true, 100_000]);
  const edit = shown(send({ t: "value", req: 2, path: ["row"], edit: true }));
  expect(edit.truncated).toBe(false);
  expect(JSON.parse(edit.text)).toEqual({ items });
});

test("copy by path that does not exist warns", () => {
  const { send } = setup();
  for (const m of [
    { t: "copy", path: ["team", "nope"], what: "value" },
    { t: "copy", path: ["team", "constructor"], what: "value" }, // not an own property
    { t: "copy", path: ["team", "users", 0], col: "missing", what: "value" },
  ] as ToWorker[]) expect(send(m)).toEqual([{ t: "warn", message: "Nothing to copy here." }]);
});

test("query results and errors", () => {
  const { send } = setup();
  expect(send({ t: "query", req: 2, mode: "jsonpath", q: "$.team.users[*].name" })[0]).toMatchObject({ t: "results", req: 2, hits: { total: 2 } });
  expect(send({ t: "query", req: 3, mode: "jsonpath", q: "$[?(" })[0]).toMatchObject({ t: "queryError", req: 3 });
  expect(send({ t: "query", req: 4, mode: "regex", q: "(" })[0]).toMatchObject({ t: "queryError", req: 4 });
});

test("table meta and rows", () => {
  const { send } = setup();
  expect(send({ t: "table", path: ["team", "users"] })[0]).toEqual({ t: "tableMeta", path: ["team", "users"], columns: ["name", "n"], count: 2 });
  expect(send({ t: "tableRows", req: 5, start: 0, end: 10, sort: { col: "n", dir: -1 }, filters: {} })[0])
    .toEqual({ t: "tableRows", req: 5, start: 0, count: 2, cells: [["B", "2"], ["A", "1"]], types: [["string", "number"], ["string", "number"]], sourceIndex: [1, 0] });
  expect(send({ t: "table", path: ["s"] })[0]).toMatchObject({ columns: [], count: 0 });
});

test("invalid bytes and JSONL", () => {
  expect(setup("{oops").out[0]).toMatchObject({ t: "parseError" });
  expect(setup('{"a":1}\n{"a":2}\n', "jsonl").out[0]).toMatchObject({ t: "loaded", tabularRoot: true });
});

test("an exception in a request becomes a warning, and the handler keeps working", () => {
  const { send } = setup();
  const out = send({ t: "reveal", path: null as unknown as [] });
  expect(out).toHaveLength(1);
  expect(out[0].t).toBe("warn");
  expect(send({ t: "copy", index: 0, what: "key" })[0]).toEqual({ t: "copyText", text: "team" });
});

test("copy value over the size limit warns instead of copying", () => {
  const out: FromWorker[] = [];
  const h = createHandler((m) => out.push(m), 10);
  h({ t: "load", bytes: enc(JSON.stringify(doc)), kind: "json" });
  out.length = 0;
  h({ t: "copy", index: 0, what: "value" });
  expect(out).toEqual([{ t: "warn", message: "Value is too large to copy (0.0 MB)" }]);
  out.length = 0;
  h({ t: "copy", index: 1, what: "value" });
  expect(out).toEqual([{ t: "copyText", text: "x" }]);
});

test("deep expand past 1,000,000 rows warns", () => {
  const { send } = setup(JSON.stringify({ a: Array.from({ length: 600_000 }, () => [1]) }));
  expect(send({ t: "toggle", index: 0, expand: true, deep: true })).toEqual([
    { t: "changed", total: 1_000_000 },
    { t: "warn", message: "Expanded the first 1,000,000 rows only." },
  ]);
});

test("ancestors: root-first rows ending with the row itself", () => {
  const { send } = setup();
  send({ t: "toggle", index: 0, expand: true, deep: true });
  const [m] = send({ t: "ancestors", req: 9, index: 6 });
  expect(m).toMatchObject({ t: "ancestors", req: 9 });
  expect((m as Extract<FromWorker, { t: "ancestors" }>).rows.map((r) => [r.index, r.key])).toEqual([[0, "team"], [1, "users"], [5, 1], [6, "name"]]);
});

test("messages before load are ignored; duplicate key warns once after loaded", () => {
  const out: FromWorker[] = [];
  createHandler((m) => out.push(m))({ t: "rows", req: 1, start: 0, end: 5 });
  expect(out).toEqual([]);
  expect(setup('{"a":1,"a":2,"b":{"c":1,"c":2}}').out.map((m) => m.t)).toEqual(["loaded", "warn"]);
  expect(setup('{"a":1,"a":2}').out[1]).toEqual({ t: "warn", message: 'Duplicate key "a" at $ (last value shown)' });
});

const reloaded = (users: object[]) => enc(JSON.stringify({ team: { users }, s: "x" }));

test("keep-load restores expanded nodes and selection", () => {
  const { send } = setup();
  send({ t: "toggle", index: 0, expand: true }); // team
  send({ t: "toggle", index: 1, expand: true }); // team.users → team, users, users[0], users[1], s
  const out = send({ t: "load", bytes: reloaded([{ name: "A", n: 1 }, { name: "Bea", n: 2 }]), kind: "json", keep: { selected: 3 } });
  expect(out[0]).toMatchObject({ t: "loaded", total: 5, focus: 3 });
  expect((send({ t: "copy", index: 3, what: "path" })[0] as any).text).toBe("$.team.users[1]");
});

test("selection falls back to the nearest ancestor", () => {
  const { send } = setup();
  send({ t: "toggle", index: 0, expand: true });
  send({ t: "toggle", index: 1, expand: true });
  const out = send({ t: "load", bytes: reloaded([{ name: "A", n: 1 }]), kind: "json", keep: { selected: 3 } });
  expect(out[0]).toMatchObject({ t: "loaded", total: 4, focus: 1 }); // team.users
});

test("a load without keep starts fresh", () => {
  const { send } = setup();
  send({ t: "toggle", index: 0, expand: true });
  const out = send({ t: "load", bytes: reloaded([{ name: "A" }]), kind: "json" });
  expect(out[0]).toMatchObject({ t: "loaded", total: 2 });
  expect(out[0]).not.toHaveProperty("focus");
});

test("overlapping keep-loads: invalid then valid keeps the place", () => {
  const { send } = setup();
  send({ t: "toggle", index: 0, expand: true });
  send({ t: "toggle", index: 1, expand: true });
  expect(send({ t: "load", bytes: enc('{"team":'), kind: "json", keep: { selected: 3 } })[0]).toMatchObject({ t: "parseError" });
  const out = send({ t: "load", bytes: reloaded([{ name: "A" }, { name: "B" }]), kind: "json", keep: { selected: -1 } });
  expect(out[0]).toMatchObject({ t: "loaded", keep: true, total: 5, focus: 3 });
});

test("overlapping keep-loads: the second (selection unknown) keeps the first's selection", () => {
  const { send } = setup();
  send({ t: "toggle", index: 0, expand: true });
  send({ t: "toggle", index: 1, expand: true });
  send({ t: "load", bytes: reloaded([{ name: "A" }, { name: "B" }]), kind: "json", keep: { selected: 3 } });
  const out = send({ t: "load", bytes: reloaded([{ name: "A" }, { name: "B" }, { name: "C" }]), kind: "json", keep: { selected: -1 } });
  expect(out[0]).toMatchObject({ t: "loaded", keep: true, total: 6, focus: 3 });
});

test("an undo can put back a JSONC value (comments, trailing comma)", () => {
  const { send } = setup('{"a": 5}');
  expect(send({ t: "edit", path: ["a"], json: "[1, /* x */ 2,]" })[0]).toMatchObject({ t: "changed" });
  expect(send({ t: "value", req: 1, path: ["a", 1] })[0]).toMatchObject({ shown: { text: "2" } });
});

test("goTo reveals the path; a missing part comes back as a note on the deepest part found", () => {
  const { send } = setup();
  const ok = send({ t: "goTo", paths: [["team", "users", "1", "name"]] })[0] as Extract<FromWorker, { t: "changed" }>;
  expect(ok).toMatchObject({ t: "changed" });
  expect(ok.focus).toBeGreaterThan(0);
  expect(ok.note).toBeUndefined();
  expect(send({ t: "goTo", paths: [["team", "x"]] })[0]).toMatchObject({ t: "changed", focus: 0, note: 'No "x" in $.team' });
});

test("review: goTo the root selects the first row; into an invalid JSONL line, the line with a note", () => {
  expect(setup().send({ t: "goTo", paths: [[]] })[0]).toMatchObject({ t: "changed", focus: 0 });
  const { send } = setup('{"a":1}\n{bad\n', "jsonl");
  const r = send({ t: "goTo", paths: [[1, "raw"]] })[0] as Extract<FromWorker, { t: "changed" }>;
  expect(r.note).toBe('$[1] is an invalid line: no "raw"');
  expect(r.focus).toBe(1);
});

describe("remember the place", () => {
  test("place: the expanded containers (parents first) and the selected node's path", () => {
    const { send } = setup();
    send({ t: "toggle", index: 0, expand: true }); // team
    send({ t: "toggle", index: 1, expand: true }); // team.users
    expect(send({ t: "place", selected: 3 })).toEqual([{ t: "place", open: [["team"], ["team", "users"]], sel: ["team", "users", 1] }]);
    expect(send({ t: "place", selected: 99 })).toEqual([{ t: "place", open: [["team"], ["team", "users"]], sel: null }]);
  });

  test("place: at most 1,000 expanded containers, the first ones", () => {
    const { send } = setup(JSON.stringify(Array.from({ length: 1500 }, () => [1])));
    send({ t: "toggle", index: 0, expand: false }); // no-op: the root's items are rows
    for (let i = 1499; i >= 0; i--) send({ t: "toggle", index: i, expand: true });
    const out = send({ t: "place", selected: 0 })[0] as Extract<FromWorker, { t: "place" }>;
    expect(out.open.length).toBe(1000);
    expect(out.open[0]).toEqual([0]);
    expect(out.open[999]).toEqual([999]);
  });

  test("a load with a place expands it and focuses the selected node", () => {
    const { send } = setup();
    const out = send({ t: "load", bytes: enc(JSON.stringify(doc)), kind: "json", place: { open: [["team"], ["team", "users"]], sel: ["team", "users", 1] } });
    expect(out[0]).toMatchObject({ t: "loaded", total: 5, focus: 3 });
    expect(out[0]).not.toHaveProperty("keep");
    expect((send({ t: "copy", index: 3, what: "path" })[0] as any).text).toBe("$.team.users[1]");
  });

  test("a place in a file that changed: gone containers are skipped, a gone selection goes to its parent", () => {
    const { send } = setup();
    const out = send({ t: "load", bytes: reloaded([{ name: "A" }]), kind: "json", place: { open: [["team"], ["team", "users"], ["gone"]], sel: ["team", "users", 5] } });
    expect(out[0]).toMatchObject({ t: "loaded", total: 4, focus: 1 });
  });

  test("a place keeps index and key apart in JSONL (line 2 is index 1)", () => {
    const { send } = setup('{"a":1}\n{"b":{"c":1}}\n', "jsonl");
    const out = send({ t: "load", bytes: enc('{"a":1}\n{"b":{"c":1}}\n'), kind: "jsonl", place: { open: [[1], [1, "b"]], sel: [1, "b", "c"] } });
    expect(out[0]).toMatchObject({ t: "loaded", total: 4, focus: 3 });
  });

  test("no tree (the file does not parse): no place answer", () => {
    const { send } = setup('{"a":');
    expect(send({ t: "place", selected: 0 })).toEqual([]);
  });
});

describe("export CSV", () => {
  const rows = [{ n: "A", v: 3, o: { deep: "x,y" } }, { n: "B", v: 1 }, { n: "C", v: 2, o: null }, { n: "D", v: 10 }];
  const csvText = (m: FromWorker) => new TextDecoder("utf-8", { ignoreBOM: true }).decode((m as { bytes: Uint8Array }).bytes);

  test("the rows the table shows, in its order, with full values", () => {
    const { send } = setup(JSON.stringify({ list: rows }));
    send({ t: "table", path: ["list"] });
    const sort = { col: "v", dir: -1 as const }, filters = { v: "<5" };
    const shown = send({ t: "tableRows", req: 1, start: 0, end: 50, sort, filters })[0] as { sourceIndex: number[] };
    expect(shown.sourceIndex).toEqual([0, 2, 1]);
    const out = send({ t: "exportCsv", sort, filters });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ t: "csv", rows: 3 });
    expect(csvText(out[0])).toBe('\uFEFFn,v,o\r\nA,3,"{""deep"":""x,y""}"\r\nC,2,null\r\nB,1,\r\n');
  });

  test("other sort and filters than the cached view; no table: nothing", () => {
    const { send } = setup(JSON.stringify(rows));
    send({ t: "table", path: [] });
    send({ t: "tableRows", req: 1, start: 0, end: 50, sort: null, filters: {} });
    expect(csvText(send({ t: "exportCsv", sort: { col: "n", dir: -1 }, filters: { n: "!=B" } })[0]))
      .toBe("\uFEFFn,v,o\r\nD,10,\r\nC,2,null\r\nA,3,\"{\"\"deep\"\":\"\"x,y\"\"}\"\r\n");
  });

  test("no table (e.g. between a disk reload and the table coming back): an answer, not silence", () => {
    const { send } = setup(JSON.stringify({ a: 1 }));
    expect(send({ t: "exportCsv", sort: null, filters: {} })).toEqual([{ t: "csvError", message: "The table is not ready yet. Try again." }]);
  });

  test("after an edit under a sort: the rows in the order the table now shows", () => {
    const { send } = setup(JSON.stringify(rows));
    send({ t: "table", path: [] });
    const sort = { col: "v", dir: 1 as const };
    send({ t: "tableRows", req: 1, start: 0, end: 50, sort, filters: {} });
    send({ t: "edit", path: [3, "v"], json: "0" }); // D moves to the top
    const shown = send({ t: "tableRows", req: 2, start: 0, end: 50, sort, filters: {} })[0] as { cells: string[][] };
    const csvRows = csvText(send({ t: "exportCsv", sort, filters: {} })[0]).split("\r\n").slice(1, -1);
    expect(csvRows.map((l) => l.split(",")[0])).toEqual(shown.cells.map((c) => c[0]));
    expect(csvRows[0]).toBe("D,0,");
  });
});

describe("flattened table", () => {
  const N = "\u0000";
  const people = [{ id: 1, c: { name: "Ann", a: { city: "Rome" } } }, { id: 2, c: { name: "Bo", a: { city: "Oslo" } } }];

  test("the table flattened: columns, rows, sort and filters on a nested column", () => {
    const { send } = setup(JSON.stringify({ people }));
    expect(send({ t: "table", path: ["people"], flat: true })[0])
      .toEqual({ t: "tableMeta", path: ["people"], columns: ["id", `${N}c${N}name`, `${N}c${N}a${N}city`], count: 2, flat: true });
    const city = `${N}c${N}a${N}city`;
    expect(send({ t: "tableRows", req: 1, start: 0, end: 9, sort: { col: city, dir: 1 }, filters: {} })[0])
      .toMatchObject({ cells: [["2", "Bo", "Oslo"], ["1", "Ann", "Rome"]], sourceIndex: [1, 0] });
    expect(send({ t: "tableRows", req: 2, start: 0, end: 9, sort: null, filters: { [city]: "=Rome" } })[0]).toMatchObject({ count: 1 });
    expect(send({ t: "table", path: ["people"] })[0]).toEqual({ t: "tableMeta", path: ["people"], columns: ["id", "c"], count: 2 });
  });

  test("a flattened cell: its value, its path, an edit of it, Copy Path", () => {
    const { send } = setup(JSON.stringify({ people }));
    send({ t: "table", path: ["people"], flat: true });
    const name = `${N}c${N}name`;
    expect(send({ t: "value", req: 1, path: ["people", 1], col: name })[0]).toMatchObject({ path: ["people", 1, "c", "name"], shown: { text: "Bo" } });
    expect(send({ t: "copy", path: ["people", 1], col: name, what: "path" })[0]).toEqual({ t: "copyText", text: "$.people[1].c.name" });
    send({ t: "edit", path: ["people", 1, "c", "name"], json: '"Cy"' });
    expect(send({ t: "tableRows", req: 3, start: 0, end: 9, sort: null, filters: {} })[0]).toMatchObject({ cells: [["1", "Ann", "Rome"], ["2", "Cy", "Oslo"]] });
    expect(send({ t: "value", req: 2, path: ["people", 0], col: `${N}c${N}zip` })[0]).toMatchObject({ shown: null });
  });

  test("an edit that adds a nested key adds its column", () => {
    const { send } = setup(JSON.stringify({ people }));
    send({ t: "table", path: ["people"], flat: true });
    const out = send({ t: "edit", path: ["people", 0, "c", "a"], json: '{"city":"Rome","zip":"00100"}' });
    expect(out.find((m) => m.t === "tableMeta")).toEqual({
      t: "tableMeta", path: ["people"], columns: ["id", `${N}c${N}name`, `${N}c${N}a${N}city`, `${N}c${N}a${N}zip`], count: 2, keep: true, flat: true,
    });
  });

  test("more than 500 columns: a warning, and the table stays unflattened", () => {
    const wide = [{ id: 1, o: Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`k${i}`, i])) }];
    const out = setup(JSON.stringify(wide)).send({ t: "table", path: [], flat: true });
    expect(out).toEqual([
      { t: "warn", message: "Too many nested keys to flatten (601 columns). The table stays unflattened." },
      { t: "tableMeta", path: [], columns: ["id", "o"], count: 1 },
    ]);
  });
});

test("a table request with keep is answered with keep (the same table: its sort and filters stay)", () => {
  const { send } = setup(JSON.stringify([{ a: { b: 1 } }]));
  expect(send({ t: "table", path: [], flat: true, keep: true })[0]).toEqual({ t: "tableMeta", path: [], columns: ["\u0000a\u0000b"], count: 1, keep: true, flat: true });
  const k = "\u0000a";
  const h = setup(JSON.stringify([{ [k]: "secret", a: "other" }]));
  h.send({ t: "table", path: [] });
  expect(h.send({ t: "value", req: 1, path: [0], col: k })[0]).toMatchObject({ path: [0, k], shown: { text: "secret" } });
});
