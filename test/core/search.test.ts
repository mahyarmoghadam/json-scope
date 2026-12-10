import { describe, expect, test } from "vitest";
import { applyOp, opPath, type TreeOp } from "../../src/core/ops";
import { updateHits } from "../../src/core/search";
import type { Seg } from "../../src/core/types";
import { invalidLines } from "../../src/core/parse";
import { search } from "../../src/core/search";

const d = { a: { Name: "Harbor", list: [{ Name: "Maple" }, { x: "harbor 2025" }] }, b: 5 };
test("matches keys and values, case-insensitive", () => {
  const r = search(d, "harbor", {});
  expect(r.items.map(h => h.pathText)).toEqual(["$.a.Name", "$.a.list[1].x"]);
  expect(search(d, "name", {}).total).toBe(2);
});
test("regex mode", () => { expect(search(d, "^Map", { regex: true }).items[0].pathText).toBe("$.a.list[0].Name"); });
test("invalid regex throws", () => { expect(() => search(d, "(", { regex: true })).toThrow(/Invalid regular expression/); });
test("invalid regex message has a single prefix", () => {
  let msg = "";
  try { search(d, "(", { regex: true }); } catch (e) { msg = (e as Error).message; }
  expect(msg.match(/Invalid regular expression/g)).toHaveLength(1);
});
test("cap", () => {
  const big = Array.from({ length: 1500 }, () => "hit");
  const r = search(big, "hit", {}); expect(r.items).toHaveLength(1000); expect(r.total).toBe(1500); expect(r.capped).toBe(true);
});
test("numbers match as text", () => { expect(search(d, "5", {}).items.some(h => h.pathText === "$.b")).toBe(true); });
test("array indexes are not keys; empty query is empty", () => {
  expect(search(["x", "y"], "0", {}).total).toBe(0);
  expect(search(d, "", {}).total).toBe(0);
});
test("huge array does not overflow", () => {
  expect(search(new Array(300000).fill("a"), "a", { limit: 5 }).total).toBe(300000);
});
test("raw big ints match as text", () => {
  expect(search({ n: (JSON as any).rawJSON("12345678901234567890") }, "9012", {}).total).toBe(1);
});
test("an invalid JSONL line is one leaf matched by its raw text", () => {
  const line = { invalid: true, line: 2, raw: "{oops", error: "Unexpected token" };
  invalidLines.add(line);
  expect(search([line], "oops", {}).items.map(h => h.pathText)).toEqual(["$[0]"]);
  expect(search([line], "error", {}).total).toBe(0);
  expect(search([line], "token", {}).total).toBe(0);
});

describe("updateHits equals a fresh search", () => {
  const make = () => ({
    users: [{ name: "Ada", role: "admin" }, { name: "Bob", role: "user" }, { name: "Cy", tags: ["admin", "x"] }],
    admin: true, meta: { note: "ad hoc" },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const at = (d: unknown, p: Seg[]): any => p.reduce<unknown>((v, s) => (v as Record<Seg, unknown>)[s], d);
  const queries: [string, { regex?: boolean; limit?: number }][] = [["ad", {}], ["^(admin|name)$", { regex: true }], ["ad", { limit: 2 }], ["o", { limit: 3 }]];

  function check(op: TreeOp) {
    for (const [q, opts] of queries) {
      const root = make(), hits = search(root, q, opts);
      const removed = op.k === "remove" ? at(root, op.path) : undefined;
      const r = applyOp(root, op, new Map(), (j) => JSON.parse(j));
      const upd = updateHits(hits, { op, value: op.k === "remove" ? removed : at(r.root, opPath(op)) }, r.root, q, opts);
      const fresh = search(r.root, q, opts);
      expect(upd.total).toBe(fresh.total);
      // capped = not every match is listed (true for a list that came up short, as below).
      expect(upd.capped).toBe(upd.total > upd.items.length);
      if (!opts.limit) expect(upd.capped).toBe(fresh.capped);
      // A capped list may come up short after a removal (the next hidden hits are not known): a prefix of the fresh one.
      expect(upd.items).toEqual(fresh.items.slice(0, upd.items.length));
      if (!opts.limit) expect(upd.items).toEqual(fresh.items);
    }
  }

  test("remove", () => {
    check({ k: "remove", path: ["users", 0], id: 1 });
    check({ k: "remove", path: ["users", 2, "tags", 0], id: 1 });
    check({ k: "remove", path: ["admin"], id: 1 });
    check({ k: "remove", path: ["meta", "note"], id: 1 });
  });

  test("insert", () => {
    check({ k: "insert", parent: ["users"], index: 1, json: '{"name":"Adam"}' });
    check({ k: "insert", parent: ["users"], index: 3, json: '"bad"' });
    check({ k: "insert", parent: [], index: 0, key: "address", json: "1" });
    check({ k: "insert", parent: ["meta"], index: 1, key: "zz", json: '"ad"' });
  });

  test("rename: a key that starts or stops matching", () => {
    check({ k: "rename", parent: [], from: "admin", to: "isRoot" });
    check({ k: "rename", parent: [], from: "meta", to: "admin2" });
    check({ k: "rename", parent: ["users", 1], from: "role", to: "address" });
  });

  test("set: a value edit", () => {
    for (const [q, opts] of queries) {
      const root = make(), hits = search(root, q, opts), old = root.users[1];
      root.users[1] = { name: "Adele", role: "admin" } as never;
      const upd = updateHits(hits, { k: "set", path: ["users", 1], old, value: root.users[1] }, root, q, opts);
      const fresh = search(root, q, opts);
      expect(upd.total).toBe(fresh.total);
      expect(upd.items).toEqual(fresh.items.slice(0, upd.items.length));
    }
  });

  test("hits carry their type", () => {
    expect(search({ a: [1], ab: "x" }, "a", {}).items.map((h) => h.type)).toEqual(["array", "string"]);
  });
});
