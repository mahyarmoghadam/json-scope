import { expect, test } from "vitest";
import { applyEdit, editAt } from "../../src/core/edit";
import { container, locate } from "../../src/core/scan";

const val = (t: string, l: { offset: number; length: number } | null) => (l ? t.slice(l.offset, l.offset + l.length) : null);
const J = '{\n  // "x": {\n  "a": /* } */ 1, // ]\n  "b": [1, /* , */ 2,],\n  "c": "//", /* "d": 0 */\n}';

test("locate skips comments and trailing commas", () => {
  expect(val(J, locate(J, "json", ["a"]))).toBe("1");
  expect(val(J, locate(J, "json", ["b", 1]))).toBe("2");
  expect(val(J, locate(J, "json", ["c"]))).toBe('"//"');
  expect(locate(J, "json", ["d"])).toBeNull();
  expect(locate(J, "json", ["b", 2])).toBeNull();
  expect(container(J, "json", ["b"])!.count).toBe(2);
  expect(container(J, "json", [])!.keys).toEqual(new Set(["a", "b", "c"]));
});

test("a value right before a comment ends there", () => {
  const t = '{"a": 1/*x*/, "b": true// y\n}';
  expect(val(t, locate(t, "json", ["a"]))).toBe("1");
  expect(val(t, locate(t, "json", ["b"]))).toBe("true");
});

test("a comment before the root value and inside nested containers", () => {
  const t = '/* head */ {"o": {/* } */ "p": [ // [\n 5]}}';
  expect(val(t, locate(t, "json", ["o", "p", 0]))).toBe("5");
});

test("an unterminated comment is malformed, not a hang", () => {
  expect(locate('{"a": 1, /* x', "json", ["b"])).toBeNull();
});

test("value edit in a JSONC file leaves the comments", () => {
  const e = editAt(J, "json", ["a"], "2")!;
  expect(applyEdit(J, e)).toBe(J.replace("/* } */ 1,", "/* } */ 2,"));
});
