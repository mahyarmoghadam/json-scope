import type { Seg } from "../core/types";
import { pathPending, segOf, selectedPath, toWorker } from "./state";

export function Breadcrumbs() {
  const crumbs = selectedPath.value;
  const segs = crumbs.map((c) => segOf(c.row)).filter((s): s is Seg => s !== null);
  const parts = crumbs.filter((c) => c.row.key !== null);
  return (
    <nav class="crumbs" aria-label="Path">
      <span>$</span>
      {pathPending.value && (crumbs[0]?.row.depth ?? 1) > 0 && (
        <span class="crumb"><span class="codicon codicon-chevron-right" aria-hidden="true" /><span aria-label="ancestors loading">…</span></span>
      )}
      {parts.map((c, k) => {
        const seg = segs[k], label = c.row.type === "invalid" ? `line ${c.row.key}` : typeof seg === "number" ? `[${seg}]` : seg;
        return (
          <span key={c.index} class="crumb">
            <span class="codicon codicon-chevron-right" aria-hidden="true" />
            {k < parts.length - 1
              ? <button type="button" onClick={() => toWorker({ t: "reveal", path: segs.slice(0, k + 1) })}>{label}</button>
              : <span aria-current="location">{label}</span>}
          </span>
        );
      })}
    </nav>
  );
}
