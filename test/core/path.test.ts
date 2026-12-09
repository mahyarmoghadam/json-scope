import { expect, test } from "vitest";
import { formatJsonPath, formatJsPath } from "../../src/core/path";

test("simple keys and indexes", () => {
  expect(formatJsonPath(["result", "items", 3, "name"])).toBe("$.result.items[3].name");
  expect(formatJsPath(["result", "items", 3, "name"])).toBe("data.result.items[3].name");
});
test("root", () => { expect(formatJsonPath([])).toBe("$"); expect(formatJsPath([])).toBe("data"); });
test("keys that need quoting", () => {
  expect(formatJsonPath(["a.b", "it's", "", "x y", "ü", "$ok", "1a"]))
    .toBe("$['a.b']['it\\'s']['']['x y'].ü.$ok['1a']");
  expect(formatJsonPath(["a\\b"])).toBe("$['a\\\\b']");
  expect(formatJsPath(["a.b", 'q"', "", "_ok"])).toBe('data["a.b"]["q\\""][""]._ok');
});
