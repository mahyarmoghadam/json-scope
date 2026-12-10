import { explainError } from "./errors";
import { blankJsonc } from "./jsonc";
import type { InvalidLine, JsonKind, ParseResult } from "./types";

const BIG_INT_HINT = /[:\[,]\s*-?\d{16,}/;

/** Every InvalidLine parseDocument creates: identifies them by identity, so a JSON object of the same shape stays an object. */
export const invalidLines = new WeakSet<object>();

/** A JSONL line that is not valid JSON (`line`: 1-based in the file), registered in `invalidLines`. */
export function invalidLine(line: number, raw: string, error: string): InvalidLine {
  const bad: InvalidLine = { invalid: true, line, raw, error };
  invalidLines.add(bad);
  return bad;
}

export function parseText(text: string): unknown {
  if (!BIG_INT_HINT.test(text)) return JSON.parse(text);
  return JSON.parse(text, (_k, v, ctx) =>
    typeof v === "number" && !Number.isSafeInteger(v) && ctx.source && /^-?\d+$/.test(ctx.source)
      ? JSON.rawJSON(ctx.source)
      : v,
  );
}

/** Iterative node count (no recursion); every value, containers included, is one node. */
function countNodes(root: unknown): number {
  let n = 0;
  const stack = [root];
  while (stack.length) {
    const v = stack.pop();
    n++;
    if (v && typeof v === "object" && !JSON.isRawJSON(v)) for (const c of Object.values(v)) stack.push(c);
  }
  return n;
}

export function parseDocument(bytes: Uint8Array, kind: JsonKind): ParseResult {
  const t0 = performance.now();
  const text = new TextDecoder("utf-8").decode(bytes);
  const stats = { bytes: bytes.length, nodes: 0, parseMs: 0 } as ParseResult["stats"];
  const done = () => { stats.parseMs = performance.now() - t0; };

  if (text.trim() === "") {
    done();
    return { ok: false, error: { message: "The file is empty", line: 1, column: 1, context: [] }, stats };
  }

  if (kind === "json") {
    let root: unknown;
    try {
      root = parseText(text);
    } catch {
      // JSONC (comments, trailing commas): parsed again with them blanked, only after plain JSON failed.
      const blanked = blankJsonc(text);
      try {
        if (blanked === text) throw new Error();
        root = parseText(blanked);
      } catch {
        done();
        return { ok: false, error: explainError(text), stats };
      }
    }
    stats.nodes = countNodes(root);
    done();
    return { ok: true, root, stats };
  }

  const root: unknown[] = [];
  let badCount = 0;
  text.split("\n").forEach((rawLine, i) => {
    const raw = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (raw.trim() === "") return;
    let v: unknown;
    try {
      v = parseText(raw);
    } catch (e) {
      const bad = invalidLine(i + 1, raw, (e as Error).message);
      badCount++;
      stats.nodes++;
      root.push(bad);
      return;
    }
    root.push(v);
    stats.nodes += countNodes(v);
  });
  stats.lines = root.length;
  stats.invalidLines = badCount;
  done();
  return { ok: true, root, stats };
}
