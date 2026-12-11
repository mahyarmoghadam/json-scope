import { describe, expect, it } from "vitest";
import { isPlace, MAX_OPEN, remember, type Place } from "../../src/core/places";

const place = (sel: Place["sel"] = ["a"]): Place => ({ open: [["a"], ["a", 0]], sel, view: "tree" });

describe("remember", () => {
  it("appends a new file's place", () => {
    expect(remember([["u1", place()]], "u2", place(null))).toEqual([["u1", place()], ["u2", place(null)]]);
  });

  it("moves a file it has already to the end, with its new place", () => {
    expect(remember([["u1", place()], ["u2", place()]], "u1", place(null))).toEqual([["u2", place()], ["u1", place(null)]]);
  });

  it("keeps the 50 most recent files", () => {
    let list: [string, Place][] = [];
    for (let i = 0; i < 51; i++) list = remember(list, `u${i}`, place());
    expect(list.length).toBe(50);
    expect(list[0][0]).toBe("u1");
    expect(list[49][0]).toBe("u50");
  });
});

describe("isPlace", () => {
  it("accepts a tree place, a table place and no selection", () => {
    expect(isPlace(place())).toBe(true);
    expect(isPlace({ open: [], sel: null, view: "table", table: ["rows"] })).toBe(true);
    expect(isPlace({ open: [], sel: ["1", 1], view: "tree" })).toBe(true);
  });

  it("refuses what is not a place", () => {
    for (const bad of [
      null, "x", {}, { ...place(), view: "results" }, { ...place(), open: [["a"], "b"] }, { ...place(), open: "a" },
      { ...place(), sel: "a" }, { ...place(), sel: [-1] }, { ...place(), sel: [1.5] }, { ...place(), view: "table", table: "rows" },
      { ...place(), open: Array.from({ length: MAX_OPEN + 1 }, (_, i) => [i]) },
    ]) expect(isPlace(bad), JSON.stringify(bad)?.slice(0, 60)).toBe(false);
  });

  it("allows exactly MAX_OPEN (1,000) open paths", () => {
    expect(MAX_OPEN).toBe(1000);
    expect(isPlace({ ...place(), open: Array.from({ length: MAX_OPEN }, (_, i) => [i]) })).toBe(true);
  });
});
