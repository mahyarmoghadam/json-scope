import { useEffect, useRef } from "preact/hooks";
import { helpOpen } from "./state";
import { GROUPS, SHORTCUTS, keyText } from "./shortcuts";

const mac = /Mac|iPhone|iPad/.test(navigator.platform);

/** The keyboard shortcut help: a native modal dialog (focus trap, Esc, focus return come from the platform). */
export function Help() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    // Esc closes the dialog natively; the signal follows.
    const closed = () => { helpOpen.value = false; };
    d.addEventListener("close", closed);
    return () => { d.removeEventListener("close", closed); if (d.open) d.close(); };
  }, []);
  return (
    <dialog ref={ref} class="help" aria-labelledby="help-title">
      <div class="help-head">
        <h2 id="help-title">Keyboard shortcuts</h2>
        <button type="button" class="icon" aria-label="Close" title="Close (Escape)" onClick={() => ref.current!.close()}>
          <span class="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
      {GROUPS.map((g) => (
        <section key={g} aria-labelledby={`help-${g}`}>
          <h3 id={`help-${g}`}>{g}</h3>
          <table>
            <tbody>
              {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                <tr key={s.keys + s.action}>
                  <th scope="row"><kbd>{keyText(s, mac)}</kbd></th>
                  <td>{s.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </dialog>
  );
}
