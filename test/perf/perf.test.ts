import { existsSync, readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
// @ts-expect-error plain .mjs script without types
import { generate } from "../../scripts/gen-fixture.mjs";
import { parseDocument } from "../../src/core/parse";
import { search } from "../../src/core/search";
import { TreeModel } from "../../src/core/tree";

const FILE = process.env.PERF_FILE ?? "test/fixtures/generated/20mb.json";

beforeAll(() => { if (!existsSync(FILE)) generate(20, FILE); }, 60_000);

test("parse + tree + first rows, then search, each under 1 s", () => {
  const bytes = readFileSync(FILE);
  const t0 = performance.now();
  const r = parseDocument(bytes, "json");
  if (!r.ok) throw new Error("fixture did not parse");
  const tree = new TreeModel(r.root);
  tree.rows(0, 60);
  const loadMs = performance.now() - t0;

  const t1 = performance.now();
  const hits = search(r.root, "delta", {});
  const searchMs = performance.now() - t1;

  console.log(`perf ${(bytes.length / 1048576).toFixed(1)} MB, ${r.stats.nodes} nodes: parse+tree+rows ${loadMs.toFixed(0)} ms, search ${searchMs.toFixed(0)} ms (${hits.total} hits)`);
  expect(hits.total).toBeGreaterThan(0);
  expect(loadMs).toBeLessThan(1000);
  expect(searchMs).toBeLessThan(1000);
}, 60_000);
