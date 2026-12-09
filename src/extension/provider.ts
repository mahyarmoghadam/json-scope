import * as vscode from "vscode";
import { applyRecord, makeEdit, type EditRecord } from "../core/document";
import { jsonError } from "../core/edit";
import { formatJsonPath } from "../core/path";
import type { Seg, Stats } from "../core/types";
import type { FromWebview, ToWebview } from "../shared/protocol";
import { backupId, JsonScopeDocument, kindOf } from "./document";
import { getHtml } from "./html";

export const MB = 1024 * 1024;
const TOO_LARGE = 500 * MB;

/** Files already offered for JSON Scope (or opened as text from it): not asked again this session. */
export const asked = new Set<string>();

/** What Open as Text asks when JSON Scope has unsaved edits of the file (replaceable in tests). */
export const unsavedPrompt = {
  ask: (): Thenable<string | undefined> => vscode.window.showWarningMessage(
    "JSON Scope has unsaved edits. Save them first?", { modal: true }, "Save and Open", "Open Without Them",
  ),
};

const isDirty = (uri: vscode.Uri) => vscode.window.tabGroups.all.flatMap((g) => g.tabs)
  .some((t) => t.isDirty && t.input instanceof vscode.TabInputCustom && t.input.uri.toString() === uri.toString());

/** Opens the file in the text editor. The text there is the file on disk, so unsaved JSON Scope edits are asked about first. */
export async function openAsText(uri: vscode.Uri, line?: number, column?: number): Promise<void> {
  let beside = false;
  if (isDirty(uri)) {
    const choice = await unsavedPrompt.ask();
    if (choice === "Save and Open") await vscode.workspace.save(uri);
    else if (choice === "Open Without Them") beside = true; // in its own group: the JSON Scope tab and its edits stay open
    else return;
  }
  asked.add(uri.toString()); // before the text tab opens, or the large-file prompt would offer JSON Scope again
  await vscode.commands.executeCommand("vscode.openWith", uri, "default", beside ? vscode.ViewColumn.Beside : undefined);
  const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
  if (!editor || line === undefined) return;
  const pos = new vscode.Position(Math.max(0, line - 1), Math.max(0, (column ?? 1) - 1));
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
}

const isPath = (p: unknown): p is (string | number)[] =>
  Array.isArray(p) && p.every((s) => typeof s === "string" || (Number.isInteger(s) && s >= 0));

export class JsonScopeEditorProvider implements vscode.CustomEditorProvider<JsonScopeDocument> {
  readonly panels = new Map<vscode.WebviewPanel, JsonScopeDocument>();
  /** Open documents by URI string (read by the integration tests). */
  readonly documents = new Map<string, JsonScopeDocument>();
  /** For the integration tests. */
  readonly unsavedPrompt = unsavedPrompt;
  /** Per panel, set once its file has loaded (read by the integration tests via the activate() return value). */
  readonly stats = new Map<vscode.WebviewPanel, Stats>();
  active: vscode.WebviewPanel | undefined;

  private readonly changed = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<JsonScopeDocument>>();
  readonly onDidChangeCustomDocument = this.changed.event;
  /** Per document, the last queued change: edits, undos and redos run one after another, in the order they arrived. */
  private readonly queue = new WeakMap<JsonScopeDocument, Promise<unknown>>();

  /** Asked before Save overwrites a file that changed on disk since JSON Scope read it (replaceable in tests). */
  confirmOverwrite = async (uri: vscode.Uri): Promise<boolean> =>
    (await vscode.window.showWarningMessage(
      `${vscode.workspace.asRelativePath(uri)} changed on disk since JSON Scope read it. Overwrite it?`, { modal: true }, "Overwrite",
    )) === "Overwrite";

  constructor(private readonly extensionUri: vscode.Uri, private readonly status: vscode.StatusBarItem) {}

  async openCustomDocument(uri: vscode.Uri, context: vscode.CustomDocumentOpenContext): Promise<JsonScopeDocument> {
    const doc = await JsonScopeDocument.create(uri, context.backupId);
    this.documents.set(uri.toString(), doc);
    return doc;
  }

  /**
   * Puts `json` at `path` in the document's text (not on disk: Save writes it) and records the edit for undo/redo.
   * Throws with a message for the user when `json` is invalid or nothing is at `path`.
   */
  edit(doc: JsonScopeDocument, path: Seg[], json: string): Promise<void> {
    return this.enqueue(doc, async () => {
      const err = jsonError(json);
      if (err) throw new Error(`Not valid JSON: ${err}`);
      await doc.ensureText();
      const r = makeEdit(doc.text!, doc.kind, path, json);
      if (!r) throw new Error("That value is no longer in the file. Was it changed outside JSON Scope?");
      doc.text = applyRecord(doc.text!, r, "redo");
      this.changed.fire({
        document: doc, label: `Edit ${formatJsonPath(path)}`,
        undo: () => this.enqueue(doc, () => this.step(doc, r, "undo")),
        redo: () => this.enqueue(doc, () => this.step(doc, r, "redo")),
      });
      this.postTo(doc, { t: "edited", path, json, line: r.line });
    });
  }

  /** Runs `change` after the document's earlier changes; each one reads `doc.text` only once it runs. */
  private enqueue<T>(doc: JsonScopeDocument, change: () => Promise<T>): Promise<T> {
    const done = (this.queue.get(doc) ?? Promise.resolve()).then(change);
    this.queue.set(doc, done.catch(() => undefined));
    return done;
  }

  /** Undo or redo `r`, then show the value now at its path. Refused if the text there is no longer what `r` expects. */
  private async step(doc: JsonScopeDocument, r: EditRecord, dir: "undo" | "redo"): Promise<void> {
    await doc.ensureText();
    const text = doc.text!, [from, to] = dir === "undo" ? [r.newText, r.oldText] : [r.oldText, r.newText];
    if (!text.startsWith(from, r.offset)) {
      void vscode.window.showWarningMessage(`JSON Scope: can't ${dir} "Edit ${formatJsonPath(r.path)}": that part of the file has changed.`);
      return;
    }
    doc.text = applyRecord(text, r, dir);
    this.postTo(doc, { t: "edited", path: r.path, json: to, undo: true, line: r.line });
  }

  async saveCustomDocument(doc: JsonScopeDocument): Promise<void> {
    if (doc.text === null) return;
    if (doc.mtime !== 0 && (await vscode.workspace.fs.stat(doc.uri)).mtime !== doc.mtime && !(await this.confirmOverwrite(doc.uri))) {
      throw new vscode.CancellationError();
    }
    await doc.write(doc.uri);
    doc.mtime = (await vscode.workspace.fs.stat(doc.uri)).mtime;
  }

  async saveCustomDocumentAs(doc: JsonScopeDocument, destination: vscode.Uri): Promise<void> {
    await doc.write(destination);
  }

  async revertCustomDocument(doc: JsonScopeDocument): Promise<void> {
    doc.forget();
    const panel = this.panelOf(doc);
    if (panel) await this.load(panel, doc);
  }

  async backupCustomDocument(doc: JsonScopeDocument, context: vscode.CustomDocumentBackupContext): Promise<vscode.CustomDocumentBackup> {
    await doc.write(context.destination);
    return { id: backupId(context.destination, doc.mtime), delete: () => { vscode.workspace.fs.delete(context.destination).then(undefined, () => undefined); } };
  }

  /**
   * This provider as registered for one view type. VS Code subscribes each registration to onDidChangeCustomDocument
   * and rejects edits of documents it did not open, so each registration only hears about its own documents.
   */
  for(viewType: string): vscode.CustomEditorProvider<JsonScopeDocument> {
    const onDidChangeCustomDocument: vscode.Event<vscode.CustomDocumentEditEvent<JsonScopeDocument>> = (listener, thisArgs, disposables) =>
      this.changed.event((e) => { if (e.document.viewType === viewType) listener.call(thisArgs, e); }, undefined, disposables);
    return {
      onDidChangeCustomDocument,
      openCustomDocument: async (uri, context) => Object.assign(await this.openCustomDocument(uri, context), { viewType }),
      resolveCustomEditor: (doc, panel) => this.resolveCustomEditor(doc, panel),
      saveCustomDocument: (doc) => this.saveCustomDocument(doc),
      saveCustomDocumentAs: (doc, destination) => this.saveCustomDocumentAs(doc, destination),
      revertCustomDocument: (doc) => this.revertCustomDocument(doc),
      backupCustomDocument: (doc, context) => this.backupCustomDocument(doc, context),
    };
  }

  private panelOf(doc: JsonScopeDocument): vscode.WebviewPanel | undefined {
    for (const [panel, d] of this.panels) if (d === doc) return panel;
    return undefined;
  }

  private postTo(doc: JsonScopeDocument, message: ToWebview): void {
    const panel = this.panelOf(doc);
    if (panel) this.post(message, panel);
  }

  /** Sends the document's content (unsaved edits included) to the webview, or why it cannot be shown. */
  private async load(panel: vscode.WebviewPanel, doc: JsonScopeDocument): Promise<void> {
    let bytes: Uint8Array;
    try {
      const size = doc.text === null ? (await vscode.workspace.fs.stat(doc.uri)).size : doc.text.length;
      if (size > TOO_LARGE) return this.post({ t: "tooLarge", bytes: size }, panel);
      bytes = await doc.bytes();
    } catch (err) {
      return this.post({ t: "error", message: err instanceof Error ? err.message : String(err) }, panel);
    }
    const defaultView = vscode.workspace.getConfiguration("jsonScope").get<"auto" | "tree" | "table">("defaultView", "auto");
    // readFile returns a Node Buffer; postMessage would serialize it via Buffer.toJSON as a JSON array of numbers
    // (seconds per MB, and the webview gets no bytes). A plain Uint8Array view of the same memory is sent as binary.
    this.post({ t: "file", bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), kind: doc.kind, defaultView }, panel);
  }

  resolveCustomEditor(doc: JsonScopeDocument, panel: vscode.WebviewPanel): void {
    const { uri } = doc;
    panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist")] };
    panel.webview.html = getHtml(panel.webview, this.extensionUri);
    this.panels.set(panel, doc);
    if (panel.active) this.active = panel;
    panel.onDidChangeViewState(() => {
      if (panel.active) this.active = panel;
      else if (this.active === panel) this.active = undefined;
      this.updateStatus();
    });
    panel.onDidDispose(() => {
      this.panels.delete(panel);
      this.documents.delete(uri.toString()); // one editor per document
      this.stats.delete(panel);
      if (this.active === panel) this.active = undefined;
      this.updateStatus();
    });
    panel.webview.onDidReceiveMessage((m: FromWebview) =>
      this.onMessage(panel, doc, m).catch((err) => vscode.window.showErrorMessage(`JSON Scope: ${err instanceof Error ? err.message : String(err)}`)),
    );
  }

  post(message: ToWebview, panel = this.active): void {
    try {
      void panel?.webview.postMessage(message);
    } catch {
      // The tab closed while this was on its way (e.g. a revert as the editor closes): nothing to show it in.
    }
  }

  updateStatus(): void {
    const stats = this.active && this.stats.get(this.active);
    if (!stats || !vscode.workspace.getConfiguration("jsonScope").get<boolean>("showStatusBar", true)) return this.status.hide();
    this.status.text = `${stats.nodes.toLocaleString()} nodes · ${(stats.bytes / MB).toFixed(1)} MB`;
    this.status.show();
  }

  // Webview messages are untrusted: unknown `t` falls through the switch, each case checks its fields.
  private async onMessage(panel: vscode.WebviewPanel, doc: JsonScopeDocument, m: FromWebview): Promise<void> {
    const { uri } = doc;
    if (typeof m !== "object" || m === null) return;
    const lineOrNone = (n: unknown) => (Number.isInteger(n) && (n as number) >= 1 ? (n as number) : undefined);
    switch (m.t) {
      case "ready":
        return this.load(panel, doc);
      case "copy":
        if (typeof m.text !== "string") return;
        await vscode.env.clipboard.writeText(m.text);
        vscode.window.setStatusBarMessage("Copied", 2000);
        return;
      case "openText": {
        if (typeof m.text !== "string") return;
        const doc = await vscode.workspace.openTextDocument({ content: m.text, language: m.json === true ? "json" : "plaintext" });
        await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
        return;
      }
      case "edit":
        if (!isPath(m.path) || typeof m.json !== "string") return;
        try {
          await this.edit(doc, m.path, m.json); // posts "edited"
        } catch (err) {
          this.post({ t: "editError", message: err instanceof Error ? err.message : String(err) }, panel);
        }
        return;
      case "save":
        await vscode.workspace.save(uri);
        return;
      case "openAsText":
        return openAsText(uri, lineOrNone(m.line), lineOrNone(m.column));
      case "stats":
        if (!Number.isFinite(m.stats?.nodes) || !Number.isFinite(m.stats?.bytes)) return;
        this.stats.set(panel, m.stats);
        return this.updateStatus();
      case "warn":
        if (typeof m.message !== "string") return;
        void vscode.window.showWarningMessage(m.message);
        return;
    }
  }
}
