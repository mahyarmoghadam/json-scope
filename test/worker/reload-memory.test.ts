import { expect, test, vi } from "vitest";
import type { FromWorker } from "../../src/shared/protocol";

// A probe that runs inside parseDocument, i.e. while the new content is being parsed.
const probe = vi.hoisted(() => ({ during: null as null | (() => void) }));
vi.mock("../../src/core/parse", async (orig) => {
  const m = await orig<typeof import("../../src/core/parse")>();
  return { ...m, parseDocument: (...a: Parameters<typeof m.parseDocument>) => { probe.during?.(); return m.parseDocument(...a); } };
});
const { createHandler } = await import("../../src/worker/handler");

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).buffer as ArrayBuffer;

test("a reload does not hold the old tree while the new content parses (peak memory of a reload = of an open)", () => {
  const out: FromWorker[] = [];
  const h = createHandler((m) => out.push(m));
  h({ t: "load", bytes: enc({ a: { b: 1 }, c: 2 }), kind: "json" });
  h({ t: "toggle", index: 0, expand: true });
  let answered = -1;
  probe.during = () => { out.length = 0; h({ t: "rows", req: 9, start: 0, end: 10 }); answered = out.length; };
  h({ t: "load", bytes: enc({ a: { b: 3 }, c: 4 }), kind: "json", keep: { selected: 1 } });
  probe.during = null;
  expect(answered).toBe(0); // no tree to answer from: the old one was already let go
  expect(out.find((m) => m.t === "loaded")).toMatchObject({ keep: true, total: 3, focus: 1 }); // the place is still kept
});
