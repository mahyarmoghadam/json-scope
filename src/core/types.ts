export type Seg = string | number;
export interface ExplainedError { message: string; line: number; column: number; context: { line: number; text: string }[] }
export type JsonKind = "json" | "jsonl";
export interface InvalidLine { invalid: true; line: number; raw: string; error: string }
export interface Stats { bytes: number; nodes: number; parseMs: number; lines?: number; invalidLines?: number }
export type ParseResult =
  | { ok: true; root: unknown; stats: Stats }
  | { ok: false; error: ExplainedError; stats: Stats };
export type ValueType = "object" | "array" | "string" | "number" | "boolean" | "null" | "invalid";
export interface Row { index: number; depth: number; key: Seg | null; path: Seg[]; type: ValueType; preview: string; childCount: number; expanded: boolean }
export interface Hit { path: Seg[]; pathText: string; key: Seg | null; snippet: string; type: ValueType }
export interface HitList { items: Hit[]; total: number; capped: boolean }
/** The first rows of an array, as the value panel's table shows them; `total`: the array's length. */
export interface PanelTable { columns: string[]; rows: string[][]; types: (ValueType | "")[][]; total: number }
/**
 * A value as the value panel shows it. `length`: chars of a string (or invalid line); `count`: items or keys of a container;
 * `table`: arrays only.
 */
export interface Shown {
  type: ValueType; text: string; length: number | null; count: number | null; truncated: boolean; embedded: boolean; table: PanelTable | null;
}
