import { expect, test } from "vitest";
import type { Row } from "../../src/core/types";
import { keyAction, moveIndex, visibleRange } from "../../src/webview/virtual";

test("visibleRange", () => {
  expect(visibleRange(0, 220, 1000)).toEqual({ start: 0, end: 20 });
  expect(visibleRange(2200, 220, 1000)).toEqual({ start: 90, end: 120 });
  expect(visibleRange(21900, 220, 1000)).toEqual({ start: 985, end: 1000 });
  expect(visibleRange(0, 220, 0)).toEqual({ start: 0, end: 0 });
});
test("keyAction", () => {
  const obj = { expanded: false, childCount: 2 } as Row, open = { expanded: true, childCount: 2 } as Row, leaf = { childCount: 0 } as Row;
  expect(keyAction("ArrowRight", obj)).toBe("expand"); expect(keyAction("ArrowRight", open)).toBe("child");
  expect(keyAction("ArrowLeft", open)).toBe("collapse"); expect(keyAction("ArrowLeft", leaf)).toBe("parent");
  expect(keyAction("Enter", obj)).toBe("toggle"); expect(keyAction("*", obj)).toBe("deep");
});
test("keyAction: movement, copy, and keys that need a row", () => {
  const leaf = { childCount: 0 } as Row;
  expect(keyAction("ArrowDown", undefined)).toBe("down");
  expect(keyAction("End", undefined)).toBe("end");
  expect(keyAction("Mod+c", leaf)).toBe("copy");
  expect(keyAction("ArrowRight", leaf)).toBe(null);
  expect(keyAction("Enter", leaf)).toBe(null);
  expect(keyAction("ArrowLeft", undefined)).toBe(null);
  expect(keyAction("x", leaf)).toBe(null);
});
test("visibleRange never returns start > end when scrolled past the end", () => {
  expect(visibleRange(5000, 220, 10)).toEqual({ start: 10, end: 10 });
});
test("moveIndex clamps list moves to [0, total-1] and ignores non-move actions", () => {
  expect(moveIndex("down", 4, 10, 5)).toBe(4);
  expect(moveIndex("up", 0, 10, 5)).toBe(0);
  expect(moveIndex("pageDown", 2, 10, 100)).toBe(12);
  expect(moveIndex("pageUp", 2, 10, 100)).toBe(0);
  expect(moveIndex("end", 2, 10, 100)).toBe(99);
  expect(moveIndex("home", 50, 10, 100)).toBe(0);
  expect(moveIndex("copy", 2, 10, 100)).toBeNull();
});
test("moveIndex returns null in an empty list", () => {
  expect(moveIndex("down", 0, 10, 0)).toBeNull();
  expect(moveIndex("home", 0, 10, 0)).toBeNull();
});
