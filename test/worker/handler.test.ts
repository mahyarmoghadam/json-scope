import { expect, test } from "vitest";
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
    .toEqual({ t: "tableRows", req: 5, start: 0, count: 2, cells: [["B", "2"], ["A", "1"]], sourceIndex: [1, 0] });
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
