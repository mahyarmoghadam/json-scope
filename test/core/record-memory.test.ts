import v8 from "node:v8";
import vm from "node:vm";
import { expect, test } from "vitest";
import { structuralChange } from "../../src/core/change";
import { applyRecord, makeEdit, recordOf, type EditRecord } from "../../src/core/document";

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc") as () => void;
const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed; };

// A slice of a string keeps the whole string alive in V8: undo records must not hold slices of old texts.
test("undo records do not keep old copies of the file text alive", () => {
  const n = 400_000, mb = 1024 * 1024;
  let text = JSON.stringify({ items: Array.from({ length: n }, (_, i) => ({ id: i, name: "item number " + i })) });
  const size = text.length, records: EditRecord[] = [], base = heap();
  for (let k = 0; k < 6; k++) {
    const c = structuralChange(text, "json", { k: "delete", path: ["items", 1000 * k] }, k);
    if (!c || "refused" in c) throw new Error("no change");
    const r = recordOf(text, c, 0);
    records.push(r);
    text = applyRecord(text, r, "redo");
    text.indexOf("\u0001"); // flattens the new text, as the next scan does
    const e = makeEdit(text, "json", ["items", 5, "name"], `"edited ${k} with a long enough value"`);
    records.push(e!);
    text = applyRecord(text, e!, "redo");
    text.indexOf("\u0001");
  }
  const grown = heap() - base;
  console.log(`text ${(size / mb).toFixed(1)} MB, heap grew ${(grown / mb).toFixed(1)} MB over 12 records`);
  expect(grown).toBeLessThan(2.5 * size); // the current text (and a spare), not one old copy per record
  expect(records).toHaveLength(12);
});
