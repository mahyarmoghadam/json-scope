import { Worker } from "node:worker_threads";
import * as vscode from "vscode";
import { structuralChange } from "../core/change";
import { applyRecord, makeEdit, recordOf, type EditRecord } from "../core/document";
import { jsonError } from "../core/edit";
import type { How } from "../core/format";
import { formatJsonPath } from "../core/path";
import { isPath, isPlace, remember, type Place } from "../core/places";
import type { Seg, Stats } from "../core/types";
import type { FromWebview, OpName, OpTarget, ToWebview } from "../shared/protocol";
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

/** Asked when the file changed on disk while JSON Scope has unsaved edits of it (replaceable in tests). */
export const changedPrompt = {
  ask: (name: string): Thenable<string | undefined> => vscode.window.showWarningMessage(`${name} changed on disk.`, "Reload", "Keep Mine"),
};

/** The input boxes of Rename and Add (replaceable in tests). `key`: Rename prefills (and selects) the current key. */
export const opPrompt = {
  key: (value?: string): Thenable<string | undefined> =>
    vscode.window.showInputBox({ prompt: "Key", value, valueSelection: value === undefined ? undefined : [0, value.length] }),
  value: (prefill: string): Thenable<string | undefined> => vscode.window.showInputBox({
    prompt: "Value (JSON)", value: prefill, valueSelection: [0, prefill.length],
    validateInput: (v) => { const e = jsonError(v); return e ? `Not valid JSON: ${e}` : null; },
  }),
};

/** Where Format, Minify or Sort Keys puts its result: true a new tab, false this file, undefined cancelled (replaceable in tests). */
export const reformatPrompt = {
  where: async (title: string): Promise<boolean | undefined> => {
    const pick = await vscode.window.showQuickPick(["Change this file", "Open in a new tab"], { title: `JSON Scope: ${title}` });
    return pick === undefined ? undefined : pick === "Open in a new tab";
  },
  /** Where to save a result too large for an untitled tab; undefined: cancelled. */
  saveAs: (suggested: vscode.Uri, mb: number): Thenable<vscode.Uri | undefined> => vscode.window.showSaveDialog({
    defaultUri: suggested, title: `JSON Scope: the result (${mb.toFixed(0)} MB) is too large for an untitled tab. Save it as`,
  }),
};

/** Where Export CSV writes; undefined: cancelled (replaceable in tests). */
export const csvPrompt = {
  saveAs: (suggested: vscode.Uri): Thenable<vscode.Uri | undefined> => vscode.window.showSaveDialog({
    defaultUri: suggested, filters: { CSV: ["csv"] }, title: "JSON Scope: Export Table as CSV",
  }),
};

const OPS: readonly OpName[] = ["delete", "renameKey", "addProperty", "addItem", "addTop", "deleteRow", "addRow"];

/** How long after the last change event the file is checked: a file written in several bursts reloads once. */
export const RELOAD_DELAY_MS = 300;

/** The workspaceState key of the places. */
const PLACES = "places";

/** Resolves true once `panel` is the active editor (false after a second). */
function activeSoon(panel: vscode.WebviewPanel): Promise<boolean> {
  if (panel.active) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => { clearTimeout(timer); sub.dispose(); resolve(ok); };
    const timer = setTimeout(() => done(panel.active), 1000);
    const sub = panel.onDidChangeViewState(() => { if (panel.active) done(true); });
  });
}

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

export class JsonScopeEditorProvider implements vscode.CustomEditorProvider<JsonScopeDocument> {
  readonly panels = new Map<vscode.WebviewPanel, JsonScopeDocument>();
  /** Open documents by URI string (read by the integration tests). */
  readonly documents = new Map<string, JsonScopeDocument>();
  /** For the integration tests. */
  readonly unsavedPrompt = unsavedPrompt;
  readonly changedPrompt = changedPrompt;
  readonly opPrompt = opPrompt;
  readonly reformatPrompt = reformatPrompt;
  readonly csvPrompt = csvPrompt;
  /** VS Code refuses to open an untitled tab over 50 MB to extensions: larger results are saved to a file instead. */
  newTabMax = 50 * MB;
  /** Undo record ids: the worker keeps a removed value under its record's id, so undo puts back the same value. */
  private nextId = 1;
  private readonly checkTimers = new WeakMap<JsonScopeDocument, ReturnType<typeof setTimeout>>();
  /** Per document, the outside change already asked about (by mtime): asked once while the tab stays dirty. */
  private readonly askedAbout = new WeakMap<JsonScopeDocument, number>();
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

  /** `memento`: the workspace storage, where each file's place is kept under PLACES (read by the integration tests). */
  constructor(private readonly extensionUri: vscode.Uri, private readonly status: vscode.StatusBarItem, readonly memento: vscode.Memento) {}

  /** The places of the most recently used files, most recent last (see core/places). */
  private places(): [string, Place][] {
    const list = this.memento.get<unknown>(PLACES);
    return Array.isArray(list) ? list.filter((e): e is [string, Place] => Array.isArray(e) && typeof e[0] === "string" && isPlace(e[1])) : [];
  }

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
      const r = makeEdit(doc.text!, doc.kind, path, json, doc.generation);
      if (!r) throw new Error("That value is no longer in the file. Was it changed outside JSON Scope?");
      this.record(doc, r);
      this.postTo(doc, { t: "edited", path, json, line: r.line });
    });
  }

  /** Applies `r` to the text and puts it on VS Code's undo stack. */
  private record(doc: JsonScopeDocument, r: EditRecord): void {
    doc.text = applyRecord(doc.text!, r, "redo");
    if (doc.savedAt > doc.changes) doc.savedAt = -1; // the saved state was in the redo branch this edit drops
    doc.changes++;
    this.changed.fire({
      document: doc, label: r.label ?? `Edit ${formatJsonPath(r.path)}`,
      // Counted when VS Code moves (even if step then refuses), as VS Code's own dirty state does.
      undo: () => { doc.changes--; return this.enqueue(doc, () => this.step(doc, r, "undo")); },
      redo: () => { doc.changes++; return this.enqueue(doc, () => this.step(doc, r, "redo")); },
    });
  }

  /**
   * Delete, rename or add one node (from the webview's menu or keys): asks for the key and value first (outside the
   * queue, so an open input box never holds up edits), then changes only that spot of the text, with one undo step.
   * Cancelled or refused: the webview gets `opDone`; applied: `edited` with the worker's operation.
   */
  async structural(doc: JsonScopeDocument, op: OpName, target: OpTarget): Promise<void> {
    const done = () => this.postTo(doc, { t: "opDone" });
    try {
      if (!(await this.runOp(doc, op, target))) done();
    } catch (err) {
      done();
      throw err;
    }
  }

  /** false: cancelled or refused (with a message). */
  private async runOp(doc: JsonScopeDocument, op: OpName, t: OpTarget): Promise<boolean> {
    const { path } = t, last = path[path.length - 1];
    let key: string | undefined, json: string | undefined, to: string | undefined;
    if (op === "renameKey") {
      if (typeof last !== "string") return false;
      if ((to = await opPrompt.key(last)) === undefined || to === last) return false;
    } else if (op !== "delete" && op !== "deleteRow") {
      const object = op === "addProperty" || (op === "addTop" && t.type === "object" && doc.kind === "json");
      if (object && (key = await opPrompt.key()) === undefined) return false;
      const prefill = op === "addRow" && t.cols?.length ? `{${t.cols.map((c) => `${JSON.stringify(c)}: null`).join(", ")}}` : "null";
      if ((json = (await opPrompt.value(prefill))?.trim()) === undefined || jsonError(json)) return false;
    }
    return this.enqueue(doc, async () => {
      await doc.ensureText();
      const text = doc.text!, refuse = (msg: string) => { void vscode.window.showWarningMessage(msg); return false; };
      const c = structuralChange(text, doc.kind, op === "delete" || op === "deleteRow" ? { k: "delete", path }
        : op === "renameKey" ? { k: "rename", path, to: to! }
        : { k: "insert", parent: op === "addTop" ? [] : path, ...(key !== undefined ? { key } : {}), json: json! }, this.nextId++);
      if (!c) return refuse("That value is no longer in the file. Was it changed outside JSON Scope?");
      if ("refused" in c) return refuse(c.refused);
      const r = recordOf(text, c, doc.generation);
      this.record(doc, r);
      this.postTo(doc, { t: "edited", path: r.path, json: "", op: r.op });
      return true;
    });
  }

  /**
   * Format, Minify or Sort Keys the whole document: in this file (one undo step; Sort Keys reloads the view in place)
   * or into a new untitled tab. JSONL Format (one JSON array) only goes to a new tab. Throws on invalid JSON.
   */
  async reformat(doc: JsonScopeDocument, how: How): Promise<void> {
    const title = { format: "Format", minify: "Minify", sort: "Sort Keys" }[how];
    const toTab = doc.kind === "jsonl" && how === "format" ? true : await reformatPrompt.where(title);
    if (toTab === undefined) return;
    if (toTab) {
      const text = await this.enqueue(doc, async () => { await doc.ensureText(); return doc.text!; });
      const out = await this.reformatted(doc, text, how, title);
      if (out === null) return;
      if (out.length >= this.newTabMax) return this.saveResult(doc, out, how);
      const tab = await vscode.workspace.openTextDocument({ content: out, language: doc.kind === "json" || how === "format" ? "json" : "plaintext" });
      await vscode.window.showTextDocument(tab, { preview: false });
      return;
    }
    // In the queue for its whole run: the text cannot change under it, and later edits wait for it.
    return this.enqueue(doc, async () => {
      await doc.ensureText();
      const text = doc.text!, out = await this.reformatted(doc, text, how, title);
      // Cancelled, or the text was dropped meanwhile (Revert File, Reload, the tab closed): the result is for a text gone.
      if (out === null || doc.text !== text) return;
      if (out === text) { void vscode.window.showInformationMessage(`JSON Scope: ${title}: nothing to change.`); return; }
      // The undo record keeps the text before: one more copy of the file in memory while it is on the undo stack.
      this.record(doc, { path: [], offset: 0, oldText: text, newText: out, gen: doc.generation, label: title, whole: how === "sort" ? "reload" : "same" });
      if (how === "sort") await this.reload(doc);
    });
  }

  /** Saves a large result where the user chooses (next to the file by default) and opens it in JSON Scope. */
  private async saveResult(doc: JsonScopeDocument, out: string, how: How): Promise<void> {
    const name = doc.uri.path.slice(doc.uri.path.lastIndexOf("/") + 1), dot = name.lastIndexOf(".");
    const array = doc.kind === "jsonl" && how === "format"; // JSONL Format makes one JSON array
    const ext = array || dot <= 0 ? ".json" : name.slice(dot);
    const suggested = vscode.Uri.joinPath(doc.uri, "..", `${dot > 0 ? name.slice(0, dot) : name}.${{ format: "formatted", minify: "min", sort: "sorted" }[how]}${ext}`);
    const target = await reformatPrompt.saveAs(suggested, out.length / MB);
    if (!target) return;
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(out));
    await vscode.commands.executeCommand("vscode.openWith", target, doc.kind === "jsonl" && !array ? "jsonScope.lines" : "jsonScope.viewer");
  }

  /** reformatText of `doc`'s `text` in a thread, under a cancellable progress notification; null if cancelled or the tab closed. */
  private reformatted(doc: JsonScopeDocument, text: string, how: How, title: string): Thenable<string | null> {
    const editor = vscode.workspace.getConfiguration("editor", { languageId: "json" });
    const indent = editor.get<boolean>("insertSpaces", true) ? " ".repeat(editor.get<number>("tabSize", 4)) : "\t";
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `JSON Scope: ${title}…`, cancellable: true }, (_, token) =>
      new Promise<string | null>((resolve, reject) => {
        const thread = new Worker(vscode.Uri.joinPath(this.extensionUri, "dist", "reformat.js").fsPath);
        const closed = this.panelOf(doc)?.onDidDispose(() => { end(); resolve(null); });
        const end = () => { closed?.dispose(); void thread.terminate(); };
        token.onCancellationRequested(() => { end(); resolve(null); });
        thread.once("message", (m: { text?: string; error?: string }) => { end(); if (m.error === undefined) resolve(m.text!); else reject(new Error(m.error)); });
        thread.once("error", (err) => { end(); reject(err); });
        thread.postMessage([text, doc.kind, how, indent]);
      }));
  }

  /** The view shows the document's text again, keeping its place. */
  private async reload(doc: JsonScopeDocument): Promise<void> {
    const panel = this.panelOf(doc);
    if (panel) await this.load(panel, doc, true);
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
    // An older generation: the text was re-read from disk since (Revert, Reload), so `offset` means nothing now.
    if (r.gen !== doc.generation || !text.startsWith(from, r.offset)) {
      void vscode.window.showWarningMessage(`JSON Scope: can't ${dir} "${r.label ?? `Edit ${formatJsonPath(r.path)}`}": that part of the file has changed.`);
      return;
    }
    doc.text = applyRecord(text, r, dir);
    if (r.whole) {
      if (r.whole === "reload") await this.reload(doc);
      return;
    }
    const op = dir === "undo" ? r.inverse : r.op;
    this.postTo(doc, op ? { t: "edited", path: r.path, json: "", undo: true, op } : { t: "edited", path: r.path, json: to, undo: true, line: r.line });
  }

  /** Queued with edits and disk checks, so a check never sees the file written but `diskMtime` not yet updated. */
  saveCustomDocument(doc: JsonScopeDocument): Promise<void> {
    return this.enqueue(doc, async () => {
      if (doc.text === null) return;
      if (doc.mtime !== 0 && (await vscode.workspace.fs.stat(doc.uri)).mtime !== doc.mtime && !(await this.confirmOverwrite(doc.uri))) {
        throw new vscode.CancellationError();
      }
      await doc.write(doc.uri);
      doc.mtime = doc.diskMtime = (await vscode.workspace.fs.stat(doc.uri)).mtime;
      doc.savedAt = doc.changes;
    });
  }

  async saveCustomDocumentAs(doc: JsonScopeDocument, destination: vscode.Uri): Promise<void> {
    await doc.write(destination);
    doc.savedAt = doc.changes;
  }

  async revertCustomDocument(doc: JsonScopeDocument): Promise<void> {
    const keep = doc.keepPlace;
    doc.keepPlace = false;
    doc.forget(); // first: it reads whether the dropped text had unsaved edits
    doc.savedAt = doc.changes;
    const panel = this.panelOf(doc);
    if (panel) await this.load(panel, doc, keep);
  }

  /** Watches the document's file: a change (or the file coming back) is checked RELOAD_DELAY_MS after the last event. */
  private watch(panel: vscode.WebviewPanel, doc: JsonScopeDocument): vscode.Disposable {
    const name = doc.uri.path.slice(doc.uri.path.lastIndexOf("/") + 1);
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(doc.uri, ".."), name));
    const soon = () => this.scheduleCheck(panel, doc);
    return vscode.Disposable.from(
      w, w.onDidChange(soon), w.onDidCreate(soon),
      // The tab turned clean (e.g. undo back to the save point after Keep Mine): catch up with the file.
      vscode.window.tabGroups.onDidChangeTabs((e) => {
        if (e.changed.some((t) => !t.isDirty && t.input instanceof vscode.TabInputCustom && t.input.uri.toString() === doc.uri.toString())) soon();
      }),
      { dispose: () => clearTimeout(this.checkTimers.get(doc)) },
    );
  }

  private scheduleCheck(panel: vscode.WebviewPanel, doc: JsonScopeDocument): void {
    clearTimeout(this.checkTimers.get(doc));
    this.checkTimers.set(doc, setTimeout(() => {
      this.enqueue(doc, () => this.checkDisk(panel, doc)).catch(() => undefined);
    }, RELOAD_DELAY_MS));
  }

  /** Reloads (keeping the place) if the file changed on disk; with unsaved edits, asks first. Queued with edits. */
  private async checkDisk(panel: vscode.WebviewPanel, doc: JsonScopeDocument): Promise<void> {
    let mtime: number;
    try {
      ({ mtime } = await vscode.workspace.fs.stat(doc.uri));
    } catch {
      return; // gone for now (e.g. deleted before being written again): the create event checks again
    }
    if (mtime === doc.diskMtime) return; // our own save, or nothing new
    if (!doc.dirty) {
      doc.forget(true);
      return this.load(panel, doc, true);
    }
    if (this.askedAbout.get(doc) === mtime) return;
    this.askedAbout.set(doc, mtime);
    // Not awaited: the question may stay open, and edits must not wait for it.
    void changedPrompt.ask(doc.uri.path.slice(doc.uri.path.lastIndexOf("/") + 1)).then(async (choice) => {
      if (choice !== "Reload" || !this.panels.has(panel) || !doc.dirty) return;
      // The revert command ignores a URI and reverts the active editor: make this one active first, or do nothing.
      panel.reveal(panel.viewColumn, false);
      if (!(await activeSoon(panel))) return;
      doc.keepPlace = true;
      await vscode.commands.executeCommand("workbench.action.files.revert");
      doc.keepPlace = false;
    });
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
  private async load(panel: vscode.WebviewPanel, doc: JsonScopeDocument, keep = false, place?: Place): Promise<void> {
    let bytes: Uint8Array;
    doc.loads++;
    try {
      const disk = await vscode.workspace.fs.stat(doc.uri);
      const size = doc.text === null ? disk.size : doc.text.length;
      if (size > TOO_LARGE) { doc.diskMtime = disk.mtime; return this.post({ t: "tooLarge", bytes: size }, panel); }
      bytes = await doc.bytes();
      doc.diskMtime = disk.mtime; // only once read: a failed read is tried again on the next change
    } catch (err) {
      // A reload that cannot read the file now (locked mid-write, gone for a moment) keeps the view as it is.
      // shortcut: no retry timer, the writer's next change event retries; add one if a writer is seen to finish silently.
      if (keep) return;
      return this.post({ t: "error", message: err instanceof Error ? err.message : String(err) }, panel);
    }
    const defaultView = vscode.workspace.getConfiguration("jsonScope").get<"auto" | "tree" | "table">("defaultView", "auto");
    // readFile returns a Node Buffer; postMessage would serialize it via Buffer.toJSON as a JSON array of numbers
    // (seconds per MB, and the webview gets no bytes). A plain Uint8Array view of the same memory is sent as binary.
    const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.post({ t: "file", bytes: view, kind: doc.kind, defaultView, ...(keep ? { keep: true as const } : {}), ...(place ? { place } : {}) }, panel);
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
    const watching = this.watch(panel, doc);
    panel.onDidDispose(() => {
      watching.dispose();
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
        // The panel's first load: where the user was the last time (Revert and reloads keep their own behavior).
        return this.load(panel, doc, false, this.places().find(([u]) => u === uri.toString())?.[1]);
      case "place":
        if (!isPlace(m.place)) return;
        return this.memento.update(PLACES, remember(this.places(), uri.toString(), m.place));
      case "exportCsv": {
        if (!(m.bytes instanceof Uint8Array) || !Number.isInteger(m.rows) || m.rows < 0 || !isPath(m.path)) return;
        const last = m.path[m.path.length - 1], base = uri.path.split("/").pop()!.replace(/\.[^.]*$/, "");
        // A file name from a key: characters Windows refuses become _.
        const name = `${base}-${last ?? "table"}`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_") + ".csv";
        const target = await csvPrompt.saveAs(vscode.Uri.joinPath(uri, "..", name));
        if (!target) return;
        try {
          await vscode.workspace.fs.writeFile(target, m.bytes);
        } catch (err) {
          void vscode.window.showErrorMessage(`JSON Scope: Could not export the CSV: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
        const rows = `${m.rows.toLocaleString("en-US")} ${m.rows === 1 ? "row" : "rows"}`;
        void vscode.window.showInformationMessage(`JSON Scope: Exported ${rows} to ${target.path.split("/").pop()}.`, "Open")
          .then((a) => a && vscode.commands.executeCommand("vscode.open", target));
        return;
      }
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
      case "op":
        if (!OPS.includes(m.op) || !isPath(m.target?.path)) return;
        return this.structural(doc, m.op, {
          path: m.target.path, type: m.target.type, key: m.target.key,
          ...(Array.isArray(m.target.cols) && m.target.cols.every((c) => typeof c === "string") ? { cols: m.target.cols } : {}),
        });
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
