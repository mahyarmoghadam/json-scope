import { useEffect, useRef } from "preact/hooks";
import { Breadcrumbs } from "./Breadcrumbs";
import { ErrorView } from "./ErrorView";
import { Inspector } from "./Inspector";
import { Results } from "./Results";
import { confirmDeep, error, fatal, panelOpen, stats, table, toggle, tooLarge, view } from "./state";
import { Table } from "./Table";
import { Toolbar } from "./Toolbar";
import { Tree } from "./Tree";
import { ValuePanel } from "./ValuePanel";

function ConfirmDeep({ index }: { index: number }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  const close = (expand: boolean) => {
    confirmDeep.value = null;
    if (expand) toggle(index, true, true);
    document.querySelector<HTMLElement>('.tree [tabindex="0"], .tree[tabindex="0"]')?.focus();
  };
  return (
    <div class="confirm" role="alert">
      <span>Expanding everything in a file this size may be slow.</span>
      <button ref={first} type="button" onClick={() => close(true)}>Expand all</button>
      <button type="button" class="secondary" onClick={() => close(false)}>Cancel</button>
    </div>
  );
}

export function App() {
  if (tooLarge.value !== null) return <ErrorView tooLarge={tooLarge.value} />;
  if (fatal.value !== null) return <ErrorView fatal={fatal.value} />;
  if (error.value) return <ErrorView error={error.value} />;
  if (!stats.value) return <p class="loading" aria-live="polite"><span class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true" /> Loading…</p>;
  const pending = confirmDeep.value, v = view.value, tree = v === "tree";
  return (
    <div class="app">
      <Toolbar />
      {tree && <Breadcrumbs />}
      {pending !== null && <ConfirmDeep index={pending} />}
      <main class="content">
        {tree ? <Tree /> : v === "table" ? <Table key={JSON.stringify(table.value?.path)} /> : <Results />}
      </main>
      {panelOpen.value && <ValuePanel />}
      {tree && <Inspector />}
    </div>
  );
}
