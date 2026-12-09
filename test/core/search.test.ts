import { expect, test } from "vitest";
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
