import { beforeEach, describe, expect, test, vi } from "vitest";
import { structuralChange, type ChangeRequest } from "../../src/core/change";
import { applyEdit } from "../../src/core/edit";
import { search } from "../../src/core/search";
import type { FromWorker, ToWorker } from "../../src/shared/protocol";

// Spies: how often a value is parsed, and how often a table is sorted from scratch.
const probe = vi.hoisted(() => ({ parses: 0, views: 0 }));
vi.mock("../../src/core/parse", async (orig) => {
  const m = await orig<typeof import("../../src/core/parse")>();
  return { ...m, parseText: (s: string) => { probe.parses++; return m.parseText(s); } };
});
vi.mock("../../src/core/table", async (orig) => {
  const m = await orig<typeof import("../../src/core/table")>();
  return { ...m, tableView: (...a: Parameters<typeof m.tableView>) => { probe.views++; return m.tableView(...a); } };
});
const { createHandler } = await import("../../src/worker/handler");

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
beforeEach(() => { probe.parses = 0; probe.views = 0; });

function setup(data: unknown, kind: "json" | "jsonl" = "json") {
  const out: FromWorker[] = [];
  const h = createHandler((m) => out.push(m));
  h({ t: "load", bytes: enc(typeof data === "string" ? data : JSON.stringify(data)), kind });
  const send = (m: ToWorker) => { out.length = 0; h(m); return [...out]; };
  const changed = (m: ToWorker) => send(m).find((x) => x.t === "changed") as Extract<FromWorker, { t: "changed" }>;
  const rows = () => (send({ t: "rows", req: 1, start: 0, end: 1e6 })[0] as Extract<FromWorker, { t: "rows" }>).rows;
  return { send, changed, rows };
}

test("delete selects next, previous, then parent", () => {
  const { changed, rows } = setup([1, 2, 3]);
  expect(changed({ t: "apply", op: { k: "remove", path: [1], id: 1 } })).toMatchObject({ total: 2, focus: 1 }); // old 3 moved up
  expect(rows().map((r) => r.preview)).toEqual(["1", "3"]);
  expect(changed({ t: "apply", op: { k: "remove", path: [1], id: 2 } })).toMatchObject({ total: 1, focus: 0 }); // the last: previous
  expect(changed({ t: "apply", op: { k: "remove", path: [0], id: 3 } })).toMatchObject({ total: 1, focus: 0 }); // the only: the root row
  expect(rows()[0]).toMatchObject({ key: null, type: "array", childCount: 0 });

  const o = setup({ a: 1, b: 2, c: 3 });
  expect(o.changed({ t: "apply", op: { k: "remove", path: ["b"], id: 1 } })).toMatchObject({ focus: 1 });
  expect(o.rows()[1].key).toBe("c");
  expect(o.changed({ t: "apply", op: { k: "remove", path: ["c"], id: 2 } })).toMatchObject({ focus: 0 });

  const n = setup({ x: [1, 2] });
  n.send({ t: "toggle", index: 0, expand: true });
  expect(n.changed({ t: "apply", op: { k: "remove", path: ["x", 0], id: 1 } })).toMatchObject({ focus: 1 });
  expect(n.changed({ t: "apply", op: { k: "remove", path: ["x", 0], id: 2 } })).toMatchObject({ focus: 0 }); // the parent
});

test("add selects and reveals the new node", () => {
  const { changed, rows } = setup({ o: { a: 1 } });
  expect(changed({ t: "apply", op: { k: "insert", parent: ["o"], index: 1, key: "b", json: "2" } })).toMatchObject({ total: 3, focus: 2 });
  expect(rows().map((r) => r.path)).toEqual([["o"], ["o", "a"], ["o", "b"]]);
});

test("rename keeps the node selected under its new key", () => {
  const { changed, rows } = setup({ a: 1, b: 2 });
  expect(changed({ t: "apply", op: { k: "rename", parent: [], from: "a", to: "z" } })).toMatchObject({ focus: 0 });
  expect(rows().map((r) => r.key)).toEqual(["z", "b"]);
});

test("undo restores without parsing", () => {
  const { send, rows } = setup({ a: [{ deep: [1, 2] }, 2] });
  send({ t: "toggle", index: 0, expand: true });
  const before = rows();
  probe.parses = 0;
  send({ t: "apply", op: { k: "remove", path: ["a", 0], id: 5 } });
  send({ t: "apply", op: { k: "insert", parent: ["a"], index: 0, json: '{"deep":[1,2]}', id: 5 } });
  expect(probe.parses).toBe(0);
  expect(rows()).toEqual(before);
});

test("undo of deleting an invalid JSONL line", () => {
  const { send, rows } = setup('{"a":1}\noops\n{"a":3}\n', "jsonl");
  send({ t: "apply", op: { k: "remove", path: [1], id: 1 } });
  expect(rows().map((r) => r.key)).toEqual([1, 2]);
  send({ t: "apply", op: { k: "insert", parent: [], index: 1, json: "oops", id: 1, line: 2 } });
  expect(rows().map((r) => [r.key, r.type])).toEqual([[1, "object"], [2, "invalid"], [3, "object"]]);
  // Not kept (e.g. after a reload): parsed, and an invalid line comes back as one.
  send({ t: "apply", op: { k: "remove", path: [1], id: 2 } });
  send({ t: "apply", op: { k: "insert", parent: [], index: 1, json: "oops", id: 99, line: 2 } });
  expect(rows().map((r) => [r.key, r.type])).toEqual([[1, "object"], [2, "invalid"], [3, "object"]]);
});

test("table follows: no new sort, a hidden new row, a new column", () => {
  const { send, changed } = setup({ users: [{ n: 3 }, { n: 1 }, { n: 2 }] });
  send({ t: "table", path: ["users"] });
  const page = (filters: Record<string, string> = {}) =>
    send({ t: "tableRows", req: 1, start: 0, end: 50, sort: { col: "n", dir: 1 }, filters })[0] as Extract<FromWorker, { t: "tableRows" }>;
  expect(page().sourceIndex).toEqual([1, 2, 0]);
  const sorts = probe.views;
  send({ t: "apply", op: { k: "remove", path: ["users", 1], id: 1 } }); // [{n:3},{n:2}]
  expect(page().sourceIndex).toEqual([1, 0]);
  expect(page().cells).toEqual([["2"], ["3"]]);
  expect(probe.views).toBe(sorts);

  page({ n: ">2" });
  expect(changed({ t: "apply", op: { k: "insert", parent: ["users"], index: 2, json: '{"n":0}' } })).toMatchObject({ hidden: true });
  expect(changed({ t: "apply", op: { k: "insert", parent: ["users"], index: 3, json: '{"n":9}' } })).toMatchObject({ tableFocus: 1 });

  const out = send({ t: "apply", op: { k: "rename", parent: ["users", 0], from: "n", to: "m" } });
  expect(out.find((x) => x.t === "tableMeta")).toEqual({ t: "tableMeta", path: ["users"], columns: ["n", "m"], count: 4, keep: true });
});

test("delete an ancestor of the table; rename an ancestor", () => {
  const a = setup({ d: { users: [{ n: 1 }] } });
  a.send({ t: "table", path: ["d", "users"] });
  expect(a.send({ t: "apply", op: { k: "remove", path: ["d"], id: 1 } }).find((x) => x.t === "tableMeta")).toMatchObject({ columns: [] });

  const b = setup({ d: { users: [{ n: 1 }] } });
  b.send({ t: "table", path: ["d", "users"] });
  expect(b.send({ t: "apply", op: { k: "rename", parent: [], from: "d", to: "e" } }).find((x) => x.t === "tableMeta"))
    .toEqual({ t: "tableMeta", path: ["e", "users"], columns: ["n"], count: 1, keep: true });
});

test("search hits follow (and a value edit's too)", () => {
  const data = { users: [{ name: "Ada" }, { name: "Bob" }, { name: "Adam" }] };
  const { send } = setup(data);
  send({ t: "query", req: 7, mode: "search", q: "ad" });
  const r = send({ t: "apply", op: { k: "remove", path: ["users", 0], id: 1 } }).find((x) => x.t === "results");
  expect(r).toEqual({ t: "results", req: 7, hits: search({ users: [{ name: "Bob" }, { name: "Adam" }] }, "ad", {}) });
  const e = send({ t: "edit", path: ["users", 0, "name"], json: '"Adele"' }).find((x) => x.t === "results");
  expect(e).toEqual({ t: "results", req: 7, hits: search({ users: [{ name: "Adele" }, { name: "Adam" }] }, "ad", {}) });
});

test("jsonpath is not updated in place", () => {
  const { send } = setup({ a: [1, 2] });
  send({ t: "query", req: 3, mode: "jsonpath", q: "$.a[*]" });
  expect(send({ t: "apply", op: { k: "remove", path: ["a", 0], id: 1 } }).some((x) => x.t === "results")).toBe(false);
});

test("kept values are dropped on load", () => {
  const { send, rows } = setup({ a: [{ x: 1 }] });
  send({ t: "apply", op: { k: "remove", path: ["a", 0], id: 3 } });
  send({ t: "load", bytes: enc('{"a":[]}'), kind: "json" });
  probe.parses = 0;
  send({ t: "apply", op: { k: "insert", parent: ["a"], index: 0, json: "5", id: 3 } });
  expect(probe.parses).toBe(1);
  send({ t: "toggle", index: 0, expand: true });
  expect(rows()[1].preview).toBe("5");
});

describe("the host's change and the worker's tree agree with a fresh load", () => {
  const view = (text: string, kind: "json" | "jsonl") => setup(text, kind).rows().map((r) => [r.key, r.preview, r.path]);
  function roundTrip(text: string, req: ChangeRequest, kind: "json" | "jsonl" = "json") {
    const c = structuralChange(text, kind, req, 1);
    if (!c || "refused" in c) throw new Error("no change: " + JSON.stringify(c));
    const s = setup(text, kind), after = applyEdit(text, c.edit);
    s.send({ t: "apply", op: c.op });
    expect(s.rows().map((r) => [r.key, r.preview, r.path])).toEqual(view(after, kind));
    s.send({ t: "apply", op: c.inverse });
    expect(s.rows().map((r) => [r.key, r.preview, r.path])).toEqual(view(text, kind));
  }

  test("number-like keys, which JavaScript puts first", () => {
    const t = '{"name":1,"10":2,"2":3}';
    roundTrip(t, { k: "delete", path: ["name"] });
    roundTrip(t, { k: "delete", path: ["10"] });
    roundTrip(t, { k: "insert", parent: [], key: "0", json: "0" });
    roundTrip(t, { k: "insert", parent: [], key: "a", json: "0" });
    roundTrip(t, { k: "rename", path: ["2"], to: "x" });
    roundTrip(t, { k: "rename", path: ["name"], to: "5" });
    roundTrip('{"name":{}}', { k: "insert", parent: [], key: "0", json: "1" });
  });

  test("a duplicated sibling key", () => {
    roundTrip('{"a":1,"b":2,"a":3,"c":4}', { k: "delete", path: ["b"] });
    roundTrip('{"a":1,"b":2,"a":3,"c":4}', { k: "insert", parent: [], key: "d", json: "5" });
  });

  test("arrays and JSONL lines", () => {
    roundTrip("[1,2,3]", { k: "delete", path: [1] });
    roundTrip("[1,2,3]", { k: "insert", parent: [], json: "4" });
    roundTrip('{"a":1}\noops\n{"a":3}\n', { k: "delete", path: [1] }, "jsonl");
    roundTrip('{"a":1}\n{"a":3}\n', { k: "insert", parent: [], json: '{"n":1}' }, "jsonl");
  });
});

test("an apply always answers changed (applied), even when it fails or nothing is loaded", () => {
  const { send } = setup({ a: [1] });
  const out = send({ t: "apply", op: { k: "remove", path: ["gone", 3], id: 1 } });
  expect(out.find((m) => m.t === "warn")).toBeTruthy();
  expect(out.find((m) => m.t === "changed")).toMatchObject({ applied: true });
  const bad = setup("{oops");
  expect(bad.send({ t: "apply", op: { k: "remove", path: ["a"], id: 1 } })).toEqual([{ t: "changed", total: 0, applied: true }]);
});

test("after a root value edit, the tree and later operations use the new root", () => {
  const { send, rows } = setup({ a: 1 });
  send({ t: "edit", path: [], json: '{"x":1,"y":2}' });
  expect(rows().map((r) => r.key)).toEqual(["x", "y"]);
  send({ t: "apply", op: { k: "remove", path: ["x"], id: 1 } });
  expect(rows().map((r) => r.key)).toEqual(["y"]);
});
