import { expect, test } from "vitest";
import { createHandler } from "../../src/worker/handler";
import type { FromWorker, ToWorker } from "../../src/shared/protocol";

test("delete and add on a 1,000,000-item expanded, sorted, filtered table", () => {
  const n = 1_000_000, users = Array.from({ length: n }, (_, i) => ({ id: i, name: "User " + i, score: (i * 7919) % 1000 }));
  const out: FromWorker[] = [];
  const h = createHandler((m) => out.push(m));
  h({ t: "load", bytes: new TextEncoder().encode(JSON.stringify({ users })).buffer as ArrayBuffer, kind: "json" });
  h({ t: "toggle", index: 0, expand: true });
  h({ t: "table", path: ["users"] });
  h({ t: "tableRows", req: 1, start: 0, end: 50, sort: { col: "score", dir: -1 }, filters: { score: ">100" } });
  h({ t: "query", req: 2, mode: "search", q: "User 99999" });
  const time = (m: ToWorker) => { out.length = 0; const t = performance.now(); h(m); const ms = performance.now() - t; expect(out.some((x) => x.t === "warn")).toBe(false); return ms; };
  const ms: number[] = [];
  for (let k = 0; k < 3; k++) {
    ms.push(time({ t: "apply", op: { k: "remove", path: ["users", 500_000], id: k + 1 } }));
    ms.push(time({ t: "apply", op: { k: "insert", parent: ["users"], index: 500_000, json: '{"id":-1}', id: k + 1 } }));
    ms.push(time({ t: "apply", op: { k: "insert", parent: ["users"], index: 10, json: '{"id":-2,"name":"x","score":500}' } }));
    ms.push(time({ t: "apply", op: { k: "remove", path: ["users", 10], id: 100 + k } }));
  }
  console.log(`apply on 1M rows: ${ms.map((x) => x.toFixed(0)).join(", ")} ms`);
  expect(Math.max(...ms.slice(4))).toBeLessThanOrEqual(50); // the first round warms up the JIT
}, 120_000);

test("deleting and restoring a 1,000,000-row subtree while a search is active", () => {
  const n = 1_000_000, data = Array.from({ length: n }, (_, i) => ({ id: i, name: "User " + i, score: (i * 7919) % 1000 }));
  const out: FromWorker[] = [];
  const h = createHandler((m) => out.push(m));
  h({ t: "load", bytes: new TextEncoder().encode(JSON.stringify({ data, other: "zzz" })).buffer as ArrayBuffer, kind: "json" });
  const time = (m: ToWorker) => { out.length = 0; const t = performance.now(); h(m); return performance.now() - t; };
  time({ t: "query", req: 1, mode: "search", q: "zzz" }); // one hit, outside the subtree
  const del = time({ t: "apply", op: { k: "remove", path: ["data"], id: 1 } });
  expect(out.find((m) => m.t === "results")).toMatchObject({ hits: { total: 1 } });
  const undo = time({ t: "apply", op: { k: "insert", parent: [], index: 0, key: "data", json: "[]", id: 1 } });
  expect(out.find((m) => m.t === "results")).toMatchObject({ hits: { total: 1 } });
  time({ t: "forgetQuery" }); // the search was closed
  const del2 = time({ t: "apply", op: { k: "remove", path: ["data"], id: 2 } });
  expect(out.some((m) => m.t === "results")).toBe(false);
  console.log(`subtree of 1M rows with a search: delete ${del.toFixed(0)} ms, undo ${undo.toFixed(0)} ms, after closing ${del2.toFixed(0)} ms`);
  expect(del).toBeLessThanOrEqual(50);
  expect(del2).toBeLessThanOrEqual(50);
  expect(undo).toBeLessThanOrEqual(600); // the restored rows are searched again: ~3M values
}, 120_000);
