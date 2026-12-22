import * as assert from "node:assert";
import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";

const fixtures = path.resolve(__dirname, "../../../../test/fixtures");

async function activeViewType(): Promise<string | undefined> {
  for (let i = 0; i < 50; i++) {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (input instanceof vscode.TabInputCustom) return input.viewType;
    await new Promise((r) => setTimeout(r, 100));
  }
  return undefined;
}

async function waitFor(cond: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 80; i++) { if (await cond()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out waiting for ${what}`);
}

/** A fresh copy of `content` in a temp folder (tests write to it). */
function tempFile(name: string, content: string | Uint8Array): vscode.Uri {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "json-scope-")), name);
  fs.writeFileSync(file, content);
  return vscode.Uri.file(file);
}

const smallJson = () => fs.readFileSync(path.join(fixtures, "small.json"), "utf8");
const tabOf = (uri: vscode.Uri) => vscode.window.tabGroups.all.flatMap((g) => g.tabs)
  .find((t) => t.input instanceof vscode.TabInputCustom && t.input.uri.toString() === uri.toString());
const isDirty = (uri: vscode.Uri) => tabOf(uri)?.isDirty === true;
const token = () => new vscode.CancellationTokenSource().token;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function provider(): Promise<any> {
  return vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope")!.activate();
}

/** Opens `uri` in JSON Scope (alone) and waits until the webview has loaded it; returns the provider and the document. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function openDoc(uri: vscode.Uri): Promise<{ p: any; doc: any }> {
  const p = await provider();
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await vscode.commands.executeCommand("vscode.openWith", uri, "jsonScope.viewer");
  await waitFor(() => p.stats.size > 0, "the file to load");
  const doc = p.documents.get(uri.toString());
  assert.ok(doc, "no JSON Scope document for the file");
  return { p, doc };
}

/** Drops unsaved edits so closing the editor does not ask. */
async function discard(uri: vscode.Uri): Promise<void> {
  if (isDirty(uri)) await vscode.commands.executeCommand("workbench.action.files.revert");
  await waitFor(() => !isDirty(uri), "revert");
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rewrite = (uri: vscode.Uri, items: number) =>
  fs.writeFileSync(uri.fsPath, JSON.stringify({ items: Array.from({ length: items }, (_, i) => ({ id: i })), s: "ok" }, null, 2));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const nodes = (p: any): number => [...p.stats.values()][0]?.nodes ?? -1;

/** Opens a fresh temp file of `items` items and stubs the changed-on-disk prompt; `calls` records what it was asked. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function watched(name: string, answer?: string): Promise<{ p: any; doc: any; uri: vscode.Uri; calls: string[]; done(): Promise<void> }> {
  const uri = tempFile(name, "");
  rewrite(uri, 3);
  const { p, doc } = await openDoc(uri);
  const calls: string[] = [], keep = p.changedPrompt.ask;
  p.changedPrompt.ask = async (n: string) => { calls.push(n); return answer; };
  return { p, doc, uri, calls, done: async () => { p.changedPrompt.ask = keep; await discard(uri); } };
}

const tests: [string, () => Promise<void>][] = [
  ["openWith small.json opens the jsonScope.viewer custom editor and loads the file", async () => {
    const ext = vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope");
    assert.ok(ext, "extension not found");
    const provider = await ext.activate();
    await vscode.commands.executeCommand("vscode.openWith", vscode.Uri.file(path.join(fixtures, "small.json")), "jsonScope.viewer");
    assert.strictEqual(await activeViewType(), "jsonScope.viewer");
    // End to end: host reads the bytes, the webview's worker parses them and reports stats back.
    for (let i = 0; i < 100 && provider.stats.size === 0; i++) await new Promise((r) => setTimeout(r, 100));
    const [stats] = [...provider.stats.values()];
    assert.ok(stats, "the file never finished loading in the webview");
    assert.ok(stats.nodes > 0);
  }],
  ["right-click Copy JSONPath on a row copies its path", async () => {
    await vscode.env.clipboard.writeText("");
    // The argument is what VS Code passes from the row's data-vscode-context; row 0 of small.json is "result".
    await vscode.commands.executeCommand("jsonScope.copyPath", { webviewSection: "row", index: 0 });
    let text = "";
    for (let i = 0; i < 50 && !text; i++) { await new Promise((r) => setTimeout(r, 100)); text = await vscode.env.clipboard.readText(); }
    assert.strictEqual(text, "$.result");
  }],
  ["right-click Copy Value on a table cell copies the cell", async () => {
    await vscode.env.clipboard.writeText("");
    // What a table cell's data-vscode-context carries (row path + column), as for a search result (path only).
    await vscode.commands.executeCommand("jsonScope.copyValue", { webviewSection: "row", path: ["result", "items", 1], col: "name" });
    let text = "";
    for (let i = 0; i < 50 && !text; i++) { await new Promise((r) => setTimeout(r, 100)); text = await vscode.env.clipboard.readText(); }
    assert.strictEqual(text, "Beta");
  }],
  ["vscode.open on small.jsonl uses jsonScope.lines by default", async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path.join(fixtures, "small.jsonl")));
    assert.strictEqual(await activeViewType(), "jsonScope.lines");
  }],
  ["edit marks dirty, undo/redo, save writes; undo past save", async () => {
    const uri = tempFile("a.json", smallJson()), original = smallJson();
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"changed"');
    await waitFor(() => isDirty(uri), "an edit to make the tab dirty");
    await vscode.commands.executeCommand("undo");
    await waitFor(() => !isDirty(uri), "undo to clean");
    assert.strictEqual(doc.text, original);
    await vscode.commands.executeCommand("redo");
    await waitFor(() => isDirty(uri), "redo to dirty");
    await vscode.workspace.save(uri);
    await waitFor(() => !isDirty(uri), "save");
    assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), original.replace('"s": "ok"', '"s": "changed"'));
    // Undo past the save: dirty again, and saving writes the old value back.
    await vscode.commands.executeCommand("undo");
    await waitFor(() => isDirty(uri), "undo past save");
    await vscode.workspace.save(uri);
    await waitFor(() => !isDirty(uri), "second save");
    assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), original);
    await discard(uri);
  }],
  ["revert drops edits and leaves the file alone", async () => {
    const uri = tempFile("b.json", smallJson());
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"changed"');
    await vscode.commands.executeCommand("workbench.action.files.revert");
    await waitFor(() => !isDirty(uri), "revert");
    assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), smallJson());
    assert.ok(doc.text === null || doc.text === smallJson());
    await discard(uri);
  }],
  ["save as writes the edit to the new file only", async () => {
    const uri = tempFile("c.json", smallJson()), dest = tempFile("c-copy.json", "");
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"copy"');
    await p.saveCustomDocumentAs(doc, dest, token());
    assert.ok(fs.readFileSync(dest.fsPath, "utf8").includes('"s": "copy"'));
    assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), smallJson());
    await discard(uri);
  }],
  ["bom-crlf round trip: edit, undo, save leaves the bytes identical", async () => {
    const bytes = new TextEncoder().encode("\ufeff" + smallJson().replace(/\n/g, "\r\n"));
    const uri = tempFile("d.json", bytes);
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"x"');
    await vscode.commands.executeCommand("undo");
    await waitFor(() => !isDirty(uri), "undo");
    await p.saveCustomDocument(doc, token()); // directly: VS Code may skip saving a clean tab
    assert.deepStrictEqual(new Uint8Array(fs.readFileSync(uri.fsPath)), bytes);
    await discard(uri);
  }],
  ["two quick edits both apply, in order", async () => {
    const uri = tempFile("e.json", smallJson());
    const { p, doc } = await openDoc(uri);
    await Promise.all([p.edit(doc, ["s"], '"1"'), p.edit(doc, ["result", "items", 0, "name"], '"A"')]);
    const v = JSON.parse(doc.text);
    assert.strictEqual(v.s, "1");
    assert.strictEqual(v.result.items[0].name, "A");
    await discard(uri);
  }],
  ["edit of a missing path is refused", async () => {
    const uri = tempFile("f.json", smallJson());
    const { p, doc } = await openDoc(uri);
    await assert.rejects(p.edit(doc, ["nope"], "1"), /That value is no longer in the file\. Was it changed outside JSON Scope\?/);
    assert.ok(!isDirty(uri));
    await discard(uri);
  }],
  ["save after an external change asks, and No keeps the file", async () => {
    const uri = tempFile("g.json", smallJson());
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"mine"');
    const external = smallJson().replace('"s": "ok"', '"s": "theirs"');
    fs.writeFileSync(uri.fsPath, external);
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(uri.fsPath, later, later); // a different mtime even on coarse file systems
    let asked = false;
    const keep = p.confirmOverwrite;
    p.confirmOverwrite = async () => { asked = true; return false; };
    try {
      await assert.rejects(p.saveCustomDocument(doc, token()));
    } finally {
      p.confirmOverwrite = keep;
    }
    assert.ok(asked, "the user was asked before overwriting");
    assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), external);
    await discard(uri);
  }],
  ["JSONL in jsonScope.lines: fixing an invalid line marks dirty, undo restores it, save writes", async () => {
    const original = fs.readFileSync(path.join(fixtures, "small.jsonl"), "utf8");
    const uri = tempFile("h.jsonl", original);
    const p = await provider();
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await vscode.commands.executeCommand("vscode.open", uri);
    assert.strictEqual(await activeViewType(), "jsonScope.lines");
    await waitFor(() => p.stats.size > 0, "the file to load");
    const doc = p.documents.get(uri.toString());
    await p.edit(doc, [2], '{"id": 3, "event": "fixed"}');
    await waitFor(() => isDirty(uri), "an edit to make the tab dirty");
    await vscode.commands.executeCommand("undo");
    await waitFor(() => !isDirty(uri), "undo to clean");
    assert.strictEqual(doc.text, original);
    await vscode.commands.executeCommand("redo");
    await waitFor(() => isDirty(uri), "redo");
    await vscode.workspace.save(uri);
    await waitFor(() => !isDirty(uri), "save");
    assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), original.replace('{"id": 3, "event": oops}', '{"id":3,"event":"fixed"}'));
    await discard(uri);
  }],
  ["backup, then opening from the backup restores the unsaved edits", async () => {
    const uri = tempFile("i.json", "﻿" + smallJson()), dest = tempFile("i.backup", "");
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"unsaved"');
    const backup = await p.backupCustomDocument(doc, { destination: dest }, token());
    const restored = await p.openCustomDocument(uri, { backupId: backup.id, untitledDocumentData: undefined }, token());
    assert.strictEqual(restored.text, doc.text);
    assert.strictEqual(restored.bom, true);
    assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), "﻿" + smallJson()); // the file itself is untouched
    p.documents.set(uri.toString(), doc); // openCustomDocument replaced the entry: put the open editor's back
    await discard(uri);
  }],
  ["Open as Text with unsaved edits asks; Cancel opens nothing, Open Without Them keeps the edits", async () => {
    const uri = tempFile("j.json", smallJson());
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"unsaved"');
    await waitFor(() => isDirty(uri), "dirty");
    const textTab = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs)
      .some((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === uri.toString());
    const keep = p.unsavedPrompt.ask;
    const asked: string[] = [];
    try {
      p.unsavedPrompt.ask = async () => { asked.push("cancel"); return undefined; };
      await vscode.commands.executeCommand("jsonScope.openAsText", uri);
      assert.deepStrictEqual(asked, ["cancel"]);
      assert.ok(!textTab(), "Cancel opens no text editor");
      p.unsavedPrompt.ask = async () => { asked.push("without"); return "Open Without Them"; };
      await vscode.commands.executeCommand("jsonScope.openAsText", uri);
      await waitFor(textTab, "the text editor");
      assert.ok(isDirty(uri), "the JSON Scope tab keeps its unsaved edits");
      assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), smallJson());
    } finally {
      p.unsavedPrompt.ask = keep;
    }
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor"); // the text editor, beside
    await discard(uri);
  }],
  ["Open as Text with unsaved edits: Save and Open writes the file first", async () => {
    const uri = tempFile("k.json", smallJson());
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"saved"');
    await waitFor(() => isDirty(uri), "dirty");
    const keep = p.unsavedPrompt.ask;
    try {
      p.unsavedPrompt.ask = async () => "Save and Open";
      await vscode.commands.executeCommand("jsonScope.openAsText", uri);
    } finally {
      p.unsavedPrompt.ask = keep;
    }
    assert.ok(fs.readFileSync(uri.fsPath, "utf8").includes('"s": "saved"'));
    await waitFor(() => !isDirty(uri), "saved");
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  }],
  ["undo/redo after the text was unloaded run one at a time, in order with edits", async () => {
    const uri = tempFile("l.json", smallJson()), original = smallJson();
    const { p, doc } = await openDoc(uri);
    const events: { undo(): Promise<void>; redo(): Promise<void> }[] = [];
    const sub = p.onDidChangeCustomDocument((e: (typeof events)[number]) => events.push(e));
    try {
      await p.edit(doc, ["s"], '"a"');
      await p.edit(doc, ["result", "items", 0, "name"], '"B"');
      await p.saveCustomDocument(doc, token());
      doc.forget(); // as after Revert File: the next step reads the file again
      // Two undos at once: both must land, not the second overwriting the first.
      await Promise.all([events[1].undo(), events[0].undo()]);
      assert.strictEqual(doc.text, original);
      // An edit racing an undo is applied to the undone text (state on disk = A only, as after saving it and reverting).
      await p.saveCustomDocument(doc, token());
      await events[0].redo();
      await p.saveCustomDocument(doc, token());
      doc.forget();
      await Promise.all([events[0].undo(), p.edit(doc, ["result", "items", 1, "name"], '"Z"')]);
      const v = JSON.parse(doc.text);
      assert.strictEqual(v.s, "ok");
      assert.strictEqual(v.result.items[1].name, "Z");
    } finally {
      sub.dispose();
    }
    await discard(uri);
  }],
  ["closing the editor releases the document's text", async () => {
    const uri = tempFile("m.json", smallJson());
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"x"');
    await waitFor(() => isDirty(uri), "dirty");
    await vscode.workspace.save(uri);
    await waitFor(() => !isDirty(uri), "clean");
    assert.ok(doc.text !== null);
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await waitFor(() => doc.text === null, "the text to be released");
  }],
  ["a backup keeps the file's mtime, so Save after a restart still asks if the file changed", async () => {
    const uri = tempFile("n.json", smallJson()), dest = tempFile("n.backup", "");
    const { p, doc } = await openDoc(uri);
    await p.edit(doc, ["s"], '"unsaved"');
    const backup = await p.backupCustomDocument(doc, { destination: dest }, token());
    const restored = await p.openCustomDocument(uri, { backupId: backup.id, untitledDocumentData: undefined }, token());
    p.documents.set(uri.toString(), doc);
    assert.ok(doc.mtime > 0);
    assert.strictEqual(restored.mtime, doc.mtime);
    await discard(uri);
  }],
  ["auto-reload: an outside change reloads and the tab stays clean", async () => {
    const { p, doc, uri, done } = await watched("r1.json");
    const loads = doc.loads, before = nodes(p);
    rewrite(uri, 5);
    await waitFor(() => doc.loads > loads, "a reload");
    await waitFor(() => nodes(p) > before, "the new content");
    assert.ok(!isDirty(uri));
    await done();
  }],
  ["auto-reload: own save does not reload or ask", async () => {
    const { p, doc, uri, calls, done } = await watched("r2.json");
    await p.edit(doc, ["s"], '"mine"');
    await waitFor(() => isDirty(uri), "dirty");
    const loads = doc.loads;
    await vscode.workspace.save(uri);
    await sleep(1000);
    assert.strictEqual(doc.loads, loads);
    assert.deepStrictEqual(calls, []);
    await done();
  }],
  ["auto-reload: two quick writes reload once, with the second content", async () => {
    const { p, doc, uri, done } = await watched("r3.json");
    const loads = doc.loads;
    rewrite(uri, 4);
    await sleep(50);
    rewrite(uri, 8);
    await sleep(1500);
    assert.strictEqual(doc.loads, loads + 1);
    await waitFor(() => nodes(p) === 1 + 1 + 8 * 2 + 1, "the second content's nodes"); // root, items, 8 × (item + id), s
    await done();
  }],
  ["auto-reload: an invalid write, then a valid one, reloads both times", async () => {
    const { p, doc, uri, done } = await watched("r4.json");
    const loads = doc.loads;
    fs.writeFileSync(uri.fsPath, '{"broken":');
    await waitFor(() => doc.loads === loads + 1, "the reload of the broken file");
    rewrite(uri, 2);
    await waitFor(() => doc.loads === loads + 2, "the reload of the fixed file");
    await waitFor(() => nodes(p) > 0, "nodes");
    await done();
  }],
  ["auto-reload: a deleted and recreated file reloads", async () => {
    const { doc, uri, done } = await watched("r5.json");
    const loads = doc.loads;
    fs.unlinkSync(uri.fsPath);
    await sleep(100);
    rewrite(uri, 6);
    await waitFor(() => doc.loads > loads, "a reload after the file came back");
    await done();
  }],
  ["auto-reload: unsaved edits + change, Keep Mine keeps them", async () => {
    const { p, doc, uri, calls, done } = await watched("r6.json", "Keep Mine");
    await p.edit(doc, ["s"], '"mine"');
    await waitFor(() => isDirty(uri), "dirty");
    rewrite(uri, 5);
    await waitFor(() => calls.length === 1, "the prompt");
    assert.deepStrictEqual(calls, ["r6.json"]);
    await sleep(500);
    assert.ok(isDirty(uri));
    assert.ok(doc.text.includes('"s": "mine"'));
    await done();
  }],
  ["auto-reload: unsaved edits + change, Reload drops them and reloads", async () => {
    const { p, doc, uri, done } = await watched("r7.json", "Reload");
    await p.edit(doc, ["s"], '"mine"');
    await waitFor(() => isDirty(uri), "dirty");
    const loads = doc.loads;
    rewrite(uri, 5);
    await waitFor(() => !isDirty(uri), "clean after Reload");
    await waitFor(() => doc.loads > loads, "a reload");
    assert.strictEqual(doc.text, null);
    await done();
  }],
  ["auto-reload: after Keep Mine, undoing to clean catches up with the file", async () => {
    const { p, doc, uri, calls, done } = await watched("r8.json", "Keep Mine");
    await p.edit(doc, ["s"], '"mine"');
    await waitFor(() => isDirty(uri), "dirty");
    rewrite(uri, 5);
    await waitFor(() => calls.length === 1, "the prompt");
    const loads = doc.loads;
    await vscode.commands.executeCommand("undo");
    await waitFor(() => !isDirty(uri), "clean");
    await waitFor(() => doc.loads > loads, "the catch-up reload");
    await done();
  }],
  ["auto-reload: Reload with another file active reverts only this file", async () => {
    const { p, doc, uri, calls, done } = await watched("r9.json", "Reload");
    await p.edit(doc, ["s"], '"mine"');
    await waitFor(() => isDirty(uri), "dirty");
    const other = await vscode.workspace.openTextDocument({ content: "keep me" });
    await vscode.window.showTextDocument(other, vscode.ViewColumn.Beside);
    assert.ok(other.isDirty);
    rewrite(uri, 5);
    await waitFor(() => calls.length === 1, "the prompt");
    await waitFor(() => !isDirty(uri), "this file reverted");
    assert.ok(other.isDirty && !other.isClosed);
    assert.strictEqual(other.getText(), "keep me");
    await vscode.window.showTextDocument(other);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    await done();
  }],
  ["auto-reload: an edit just before a disk check is not dropped", async () => {
    const { p, doc, calls, done } = await watched("r10.json", "Keep Mine");
    doc.diskMtime = -1; // as if the file had changed on disk
    const edit = p.edit(doc, ["s"], '"mine"');
    const check = p.enqueue(doc, () => p.checkDisk(p.panelOf(doc), doc));
    await edit;
    await check;
    assert.ok(doc.text?.includes('"s": "mine"'), "the edit is kept");
    assert.strictEqual(calls.length, 1, "asked instead of reloading");
    await done();
  }],
  ["auto-reload: a slow own save with a check in the middle does not ask", async () => {
    const { p, doc, uri, calls, done } = await watched("r11.json");
    await p.edit(doc, ["s"], '"mine"');
    await waitFor(() => isDirty(uri), "dirty");
    const write = doc.write.bind(doc);
    doc.write = async (target: vscode.Uri) => { await write(target); await sleep(400); };
    const saving = vscode.workspace.save(uri);
    await sleep(200); // the file is written; the save has not finished
    await p.enqueue(doc, () => p.checkDisk(p.panelOf(doc), doc));
    await saving;
    delete doc.write;
    assert.deepStrictEqual(calls, []);
    assert.ok(!isDirty(uri));
    await done();
  }],
  ["auto-reload: a reload that cannot read the file keeps the view; the next change reloads", async () => {
    const { p, doc, uri, done } = await watched("r12.json");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const posted: any[] = [], post = p.post.bind(p);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    p.post = (m: any, panel: any) => { posted.push(m); return post(m, panel); };
    const bytes = doc.bytes.bind(doc);
    let fail = true;
    doc.bytes = async () => { if (fail) throw new Error("EBUSY: resource busy or locked"); return bytes(); };
    const loads = doc.loads;
    rewrite(uri, 5);
    await waitFor(() => doc.loads > loads, "the reload attempt");
    await sleep(300);
    assert.ok(!posted.some((m) => m.t === "error"), "no error view");
    fail = false;
    rewrite(uri, 6);
    await waitFor(() => posted.some((m) => m.t === "file" && m.keep), "the reload");
    delete p.post;
    delete doc.bytes;
    await done();
  }],
  ["auto-reload (Windows): a file written under an exclusive lock reloads once released", async () => {
    if (process.platform !== "win32") return; // the lock (FileShare.None) only blocks readers on Windows
    const { p, doc, uri, done } = await watched("r13.json");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const posted: any[] = [], post = p.post.bind(p);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    p.post = (m: any, panel: any) => { posted.push(m); return post(m, panel); };
    const loads = doc.loads;
    const json = JSON.stringify({ items: Array.from({ length: 40 }, (_, i) => ({ id: i })), s: "ok" }, null, 2);
    const half = Math.floor(json.length / 2);
    const script = [
      "$f = [System.IO.File]::Open($env:LOCK_FILE, 'Create', 'ReadWrite', 'None')",
      "$a = [Text.Encoding]::UTF8.GetBytes($env:PART1); $f.Write($a, 0, $a.Length); $f.Flush()",
      "Start-Sleep -Milliseconds 1500",
      "$b = [Text.Encoding]::UTF8.GetBytes($env:PART2); $f.Write($b, 0, $b.Length); $f.Flush()",
      "Start-Sleep -Milliseconds 500",
      "$f.Close()",
    ].join("; ");
    const writer = cp.spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...process.env, LOCK_FILE: uri.fsPath, PART1: json.slice(0, half), PART2: json.slice(half) },
    });
    const exited = new Promise<number>((r) => writer.on("exit", (c) => r(c ?? -1)));
    assert.strictEqual(await exited, 0, "the locking writer ran");
    await waitFor(() => nodes(p) === 1 + 1 + 40 * 2 + 1, "the final content after the lock is released");
    assert.ok(!posted.some((m) => m.t === "error"), "no error view");
    assert.ok(!isDirty(uri));
    const sent = posted.filter((m) => m.t === "file").length;
    assert.ok(doc.loads - loads > sent, `a reload hit the lock (attempts ${doc.loads - loads}, sent ${sent})`);
    delete p.post;
    await done();
  }],
  ["structural: delete, undo, redo", async () => {
    const uri = tempFile("s1.json", smallJson()), original = smallJson();
    const { p, doc } = await openDoc(uri);
    const posted = spy(p);
    await p.structural(doc, "delete", { path: ["s"], type: "string", key: "s" });
    await waitFor(() => isDirty(uri), "dirty");
    assert.deepStrictEqual(JSON.parse(doc.text), { result: JSON.parse(original).result });
    assert.ok(posted.some((m) => m.t === "edited" && m.op?.k === "remove"), "the worker is told");
    await vscode.commands.executeCommand("undo");
    await waitFor(() => doc.text === original, "undo restores the exact text");
    assert.ok(posted.some((m) => m.t === "edited" && m.op?.k === "insert" && m.undo), "the inverse goes to the worker");
    await vscode.commands.executeCommand("redo");
    await waitFor(() => doc.text !== original, "redo");
    assert.deepStrictEqual(JSON.parse(doc.text), { result: JSON.parse(original).result });
    delete p.post;
    await discard(uri);
  }],
  ["structural: rename prompts with the key, refuses an existing key", async () => {
    const uri = tempFile("s2.json", smallJson());
    const { p, doc } = await openDoc(uri);
    const posted = spy(p), keep = p.opPrompt.key, asked: (string | undefined)[] = [];
    let answer = "result";
    p.opPrompt.key = async (v?: string) => { asked.push(v); return answer; };
    await p.structural(doc, "renameKey", { path: ["s"], type: "string", key: "s" });
    assert.deepStrictEqual(asked, ["s"]);
    assert.ok(posted.some((m) => m.t === "opDone"), "refused: the webview may send the next one");
    assert.ok(!isDirty(uri));
    answer = "t";
    await p.structural(doc, "renameKey", { path: ["s"], type: "string", key: "s" });
    await waitFor(() => isDirty(uri), "dirty");
    assert.ok(doc.text.includes('"t": "ok"'));
    p.opPrompt.key = keep;
    delete p.post;
    await discard(uri);
  }],
  ["structural: add property and add item; save writes them", async () => {
    const uri = tempFile("s3.json", smallJson());
    const { p, doc } = await openDoc(uri);
    const { key, value } = p.opPrompt, prefills: string[] = [];
    p.opPrompt.key = async () => "k";
    p.opPrompt.value = async (prefill: string) => { prefills.push(prefill); return prefills.length === 1 ? '{"x":1}' : "5"; };
    await p.structural(doc, "addProperty", { path: ["result"], type: "object", key: "result" });
    await p.structural(doc, "addItem", { path: ["result", "items", 1, "tags"], type: "array", key: "tags" });
    assert.deepStrictEqual(prefills, ["null", "null"]);
    await waitFor(() => isDirty(uri), "dirty");
    await vscode.workspace.save(uri);
    await waitFor(() => !isDirty(uri), "save");
    const saved = JSON.parse(fs.readFileSync(uri.fsPath, "utf8"));
    assert.deepStrictEqual(saved.result.k, { x: 1 });
    assert.deepStrictEqual(saved.result.items[1].tags, [5]);
    Object.assign(p.opPrompt, { key, value });
    await discard(uri);
  }],
  ["structural: Add Row is prefilled with the table's columns", async () => {
    const uri = tempFile("s4.json", smallJson());
    const { p, doc } = await openDoc(uri);
    const { value } = p.opPrompt, prefills: string[] = [];
    p.opPrompt.value = async (prefill: string) => { prefills.push(prefill); return undefined; };
    await p.structural(doc, "addRow", { path: ["result", "items"], type: "array", key: "items", cols: ["id", "name"] });
    // Flattened columns: the template nests them.
    await p.structural(doc, "addRow", { path: ["result", "items"], type: "array", key: "items", cols: ["id", "\u0000c\u0000name", "\u0000c\u0000a\u0000city"] });
    assert.deepStrictEqual(prefills, ['{"id": null, "name": null}', '{"id": null, "c": {"name": null, "a": {"city": null}}}']);
    p.opPrompt.value = value;
    await discard(uri);
  }],
  ["structural: cancel changes nothing", async () => {
    const uri = tempFile("s5.json", smallJson());
    const { p, doc } = await openDoc(uri);
    const posted = spy(p), keep = p.opPrompt.key;
    p.opPrompt.key = async () => undefined;
    await p.structural(doc, "addProperty", { path: [], type: "object", key: null });
    assert.ok(posted.some((m) => m.t === "opDone"));
    assert.ok(!posted.some((m) => m.t === "edited"));
    assert.ok(!isDirty(uri));
    p.opPrompt.key = keep;
    delete p.post;
    await discard(uri);
  }],
  ["structural: undo of a delete across a reload is refused", async () => {
    // Saved, then changed outside: the clean tab reloads on its own and VS Code keeps its undo stack.
    const { p, doc, uri, done } = await watched("s6.json");
    await p.structural(doc, "delete", { path: ["s"], type: "string", key: "s" });
    await waitFor(() => isDirty(uri), "dirty");
    await vscode.workspace.save(uri);
    await waitFor(() => !isDirty(uri), "save");
    const loads = doc.loads;
    rewrite(uri, 5);
    await waitFor(() => doc.loads > loads, "the reload");
    await vscode.commands.executeCommand("undo");
    await sleep(500);
    const disk = fs.readFileSync(uri.fsPath, "utf8");
    assert.ok(doc.text === null || doc.text === disk, "the old text was not pasted into the new content");
    await done();
  }],
  ["structural: undo of a value edit across a reload is refused too", async () => {
    const { p, doc, uri, done } = await watched("s7.json");
    await p.edit(doc, ["s"], '"mine"');
    await waitFor(() => isDirty(uri), "dirty");
    await vscode.workspace.save(uri);
    await waitFor(() => !isDirty(uri), "save");
    const loads = doc.loads;
    // The new file has exactly the text the undo expects at its offset: the text check alone would let it through.
    fs.writeFileSync(uri.fsPath, fs.readFileSync(uri.fsPath, "utf8").replace('"items"', '"Items"'));
    await waitFor(() => doc.loads > loads, "the reload");
    await vscode.commands.executeCommand("undo");
    await sleep(500);
    const disk = fs.readFileSync(uri.fsPath, "utf8");
    assert.ok(doc.text === null || doc.text === disk);
    await done();
  }],
  ["structural: undo is refused after a revert that read a different file with the same mtime", async () => {
    const uri = tempFile("s9.json", smallJson());
    const { p, doc } = await openDoc(uri);
    const events: { undo(): Promise<void> }[] = [];
    const sub = p.onDidChangeCustomDocument((e: (typeof events)[number]) => events.push(e));
    try {
      await p.edit(doc, ["s"], '"a"');
      await p.saveCustomDocument(doc, token());
      const saved = doc.mtime;
      // Written within the same timestamp: what the undo expects is still at its offset, only the length differs.
      fs.writeFileSync(uri.fsPath, fs.readFileSync(uri.fsPath, "utf8") + "  ");
      fs.utimesSync(uri.fsPath, saved / 1000, saved / 1000);
      assert.strictEqual((await vscode.workspace.fs.stat(uri)).mtime, saved, "same mtime");
      await p.revertCustomDocument(doc, token());
      await events[0].undo();
      const disk = fs.readFileSync(uri.fsPath, "utf8");
      assert.ok(doc.text === null || doc.text === disk, "the undo was refused");
    } finally {
      sub.dispose();
    }
    await discard(uri);
  }],
  ["structural: JSONL delete line, undo", async () => {
    const original = fs.readFileSync(path.join(fixtures, "small.jsonl"), "utf8");
    const uri = tempFile("s8.jsonl", original);
    const p = await provider();
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await vscode.commands.executeCommand("vscode.open", uri);
    await waitFor(() => p.stats.size > 0, "the file to load");
    const doc = p.documents.get(uri.toString());
    const posted = spy(p);
    await p.structural(doc, "delete", { path: [2], type: "invalid", key: 3 });
    await waitFor(() => isDirty(uri), "dirty");
    assert.strictEqual(doc.text, original.replace('{"id": 3, "event": oops}\n', ""));
    await vscode.commands.executeCommand("undo");
    await waitFor(() => doc.text === original, "undo");
    const inv = posted.find((m) => m.t === "edited" && m.op?.k === "insert");
    assert.deepStrictEqual(inv?.op, { k: "insert", parent: [], index: 2, json: '{"id": 3, "event": oops}', id: inv?.op.id, line: 3 });
    delete p.post;
    await discard(uri);
  }],
  ["structural: menu wiring", async () => {
    const all = await vscode.commands.getCommands(true);
    const pkg = vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope")!.packageJSON;
    const menu = pkg.contributes.menus["webview/context"] as { command: string; when?: string }[];
    const palette = pkg.contributes.menus.commandPalette as { command: string; when?: string }[];
    for (const c of ["delete", "renameKey", "addProperty", "addItem", "addTop", "addLine", "deleteRow", "addRow"].map((n) => `jsonScope.${n}`)) {
      assert.ok(all.includes(c), `${c} is registered`);
      assert.ok(menu.some((m) => m.command === c && m.when), `${c} is in the menu with a when`);
      assert.ok(palette.some((m) => m.command === c && m.when === "false"), `${c} is hidden from the palette`);
    }
  }],
  ["reformat: format and minify in place, one undo step each, the view is not reloaded", async () => {
    const original = '{"b":[1,{"c":"\\u00e9"}],"a":1.50}\n', uri = tempFile("f1.json", original);
    const { p, doc } = await openDoc(uri);
    const posted = spy(p), keep = p.reformatPrompt.where;
    p.reformatPrompt.where = async () => false;
    await vscode.commands.executeCommand("jsonScope.format");
    await waitFor(() => isDirty(uri), "dirty");
    const formatted = '{\n    "b": [\n        1,\n        {\n            "c": "\\u00e9"\n        }\n    ],\n    "a": 1.50\n}\n';
    assert.strictEqual(doc.text, formatted, "the editor's indent; numbers and escapes as written");
    await vscode.commands.executeCommand("jsonScope.minify");
    await waitFor(() => doc.text === original, "minify");
    await vscode.commands.executeCommand("undo");
    await waitFor(() => doc.text === formatted, "undo minify");
    await vscode.commands.executeCommand("undo");
    await waitFor(() => doc.text === original, "undo format");
    await vscode.commands.executeCommand("redo");
    await waitFor(() => doc.text === formatted, "redo format");
    assert.ok(!posted.some((m) => m.t === "file" || m.t === "edited"), "the data did not change: nothing sent to the view");
    p.reformatPrompt.where = keep;
    delete p.post;
    await discard(uri);
  }],
  ["reformat: sort keys reloads the view in place; undo reloads it again", async () => {
    const original = '{\n  "b": {"z": 1, "y": 2},\n  "a": [{"d": 1, "c": 2}]\n}', uri = tempFile("f2.json", original);
    const { p, doc } = await openDoc(uri);
    const posted = spy(p), keep = p.reformatPrompt.where;
    p.reformatPrompt.where = async () => false;
    await vscode.commands.executeCommand("jsonScope.sortKeys");
    await waitFor(() => isDirty(uri), "dirty");
    assert.strictEqual(doc.text, '{\n  "a": [\n    {\n      "c": 2,\n      "d": 1\n    }\n  ],\n  "b": {\n    "y": 2,\n    "z": 1\n  }\n}');
    await waitFor(() => posted.some((m) => m.t === "file" && m.keep), "the view reloads, keeping its place");
    posted.length = 0;
    await vscode.commands.executeCommand("undo");
    await waitFor(() => doc.text === original, "undo");
    await waitFor(() => posted.some((m) => m.t === "file" && m.keep), "the view reloads after undo");
    p.reformatPrompt.where = keep;
    delete p.post;
    await discard(uri);
  }],
  ["reformat: to a new tab leaves the file alone; JSONL format goes to a new tab without asking; invalid JSON is refused", async () => {
    const uri = tempFile("f3.json", '{"b":1,"a":2}');
    const { p, doc } = await openDoc(uri);
    const keep = p.reformatPrompt.where, asked: string[] = [];
    p.reformatPrompt.where = async (title: string) => { asked.push(title); return true; };
    await p.reformat(doc, "sort");
    await waitFor(() => vscode.window.activeTextEditor?.document.isUntitled === true, "the new tab");
    assert.strictEqual(vscode.window.activeTextEditor!.document.getText(), '{"a":2,"b":1}');
    assert.ok(!isDirty(uri), "the file is unchanged");
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    const lines = tempFile("f4.jsonl", '{"a":1}\n[2]\n');
    const opened = await openDoc(lines);
    await p.reformat(opened.doc, "format");
    await waitFor(() => vscode.window.activeTextEditor?.document.isUntitled === true, "the JSONL new tab");
    assert.strictEqual(vscode.window.activeTextEditor!.document.getText(), '[\n    {\n        "a": 1\n    },\n    [\n        2\n    ]\n]\n');
    assert.deepStrictEqual(asked, ["Sort Keys"], "JSONL format did not ask where");
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    const bad = tempFile("f5.json", '{"a": 1 "b": 2}');
    const b = await openDoc(bad);
    p.reformatPrompt.where = async () => false;
    await assert.rejects(p.reformat(b.doc, "minify"), /line 1, column 9/);
    assert.ok(!isDirty(bad));
    p.reformatPrompt.where = keep;
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  }],
  ["reformat: a result too large for an untitled tab is saved to a file of your choice and opened in JSON Scope", async () => {
    const uri = tempFile("f7.json", '{"b": 1, "a": 2}');
    const { p, doc } = await openDoc(uri);
    const { where, saveAs } = p.reformatPrompt, max = p.newTabMax, offered: string[] = [];
    const target = vscode.Uri.file(path.join(path.dirname(uri.fsPath), "out.json"));
    p.reformatPrompt.where = async () => true;
    p.reformatPrompt.saveAs = async (suggested: vscode.Uri) => { offered.push(path.basename(suggested.fsPath)); return target; };
    p.newTabMax = 10; // VS Code cannot open an untitled tab over 50 MB
    await p.reformat(doc, "sort");
    assert.deepStrictEqual(offered, ["f7.sorted.json"]);
    assert.strictEqual(fs.readFileSync(target.fsPath, "utf8"), '{"a":2,"b":1}');
    await waitFor(() => p.documents.has(target.toString()), "the saved file opens in JSON Scope");
    assert.ok(!isDirty(uri), "the file itself is unchanged");
    Object.assign(p.reformatPrompt, { where, saveAs });
    p.newTabMax = max;
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  }],
  ["reformat: a revert while the thread runs drops its result quietly", async () => {
    const uri = tempFile("f6.json", '{"b": 1}');
    const { p, doc } = await openDoc(uri);
    const { where } = p.reformatPrompt, reformatted = p.reformatted;
    p.reformatPrompt.where = async () => false;
    p.reformatted = async () => { await p.revertCustomDocument(doc); return '{"b":1}'; };
    await p.reformat(doc, "minify"); // no "Cannot read properties of null"
    assert.ok(!isDirty(uri));
    p.reformatPrompt.where = where;
    p.reformatted = reformatted;
    await discard(uri);
  }],
  ["jsonc: a .jsonc file opens, edits keep comments, undo is exact, save writes, Format refused", async () => {
    const C = '{\n  // about a\n  "a": 1, // a note\n  /* about b */\n  "b": 2,\n  "c": 3 // c note\n}\n', uri = tempFile("c1.jsonc", C);
    const { p, doc } = await openDoc(uri);
    assert.strictEqual(nodes(p), 4, "parsed despite the comments");
    await p.edit(doc, ["a"], "5");
    assert.strictEqual(doc.text, C.replace('"a": 1', '"a": 5'));
    await p.structural(doc, "delete", { path: ["b"], type: "number", key: "b" });
    assert.strictEqual(doc.text, '{\n  // about a\n  "a": 5, // a note\n  "c": 3 // c note\n}\n');
    await vscode.commands.executeCommand("undo");
    await vscode.commands.executeCommand("undo");
    await waitFor(() => doc.text === C, "undo twice restores the exact text");
    await vscode.commands.executeCommand("redo");
    await waitFor(() => doc.text === C.replace('"a": 1', '"a": 5'), "redo");
    await vscode.workspace.save(uri);
    await waitFor(() => !isDirty(uri), "saved");
    assert.strictEqual(fs.readFileSync(uri.fsPath, "utf8"), C.replace('"a": 1', '"a": 5'), "comments written back");
    const { where } = p.reformatPrompt;
    p.reformatPrompt.where = async () => false;
    await assert.rejects(p.reformat(doc, "minify"), /comments or trailing commas/);
    p.reformatPrompt.where = where;
    await discard(uri);
  }],
  ["go to path: Ctrl+G in a focused JSON Scope editor; a path given to the command skips the box", async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes("jsonScope.goToPath"), "registered");
    const pkg = vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope")!.packageJSON;
    const k = (pkg.contributes.keybindings as { command: string; key: string; mac?: string; when: string }[]).find((b) => b.command === "jsonScope.goToPath");
    assert.strictEqual(k?.key, "ctrl+g");
    assert.strictEqual(k?.when, "activeCustomEditorId =~ /^jsonScope\\./ && !panelFocus && !sideBarFocus && !auxiliaryBarFocus && !inQuickOpen");
    // With a path argument: no input box to wait for; an invalid one is refused without throwing.
    await vscode.commands.executeCommand("jsonScope.goToPath", "$.result");
    await vscode.commands.executeCommand("jsonScope.goToPath", "$..x");
  }],
  ["remember the place: stored for an opened file, sent with the file when it is opened again", async () => {
    const uri = tempFile("place.json", smallJson());
    const { p } = await openDoc(uri);
    const stored = () => (p.memento.get("places") as [string, unknown][] | undefined)?.find(([u]) => u === uri.toString())?.[1];
    await waitFor(() => stored() !== undefined, "the place to be stored");
    assert.deepStrictEqual(stored(), { open: [], sel: ["result"], view: "tree" });
    const place = { open: [["result"], ["result", "items"]], sel: ["result", "items", 2], view: "tree" };
    await p.memento.update("places", [[uri.toString(), place]]);
    const posted: { t: string; place?: unknown }[] = [], post = p.post;
    p.post = (m: { t: string }, panel: unknown) => { posted.push(m); return post.call(p, m, panel); };
    try {
      await openDoc(uri);
      await waitFor(() => posted.some((m) => m.t === "file"), "the file to be sent");
      assert.deepStrictEqual(posted.find((m) => m.t === "file")!.place, place);
      // The restored selection is saved back (the same place).
      await new Promise((r) => setTimeout(r, 1500));
      assert.deepStrictEqual(stored(), place);
    } finally { p.post = post; }
  }],
  ["search: Next and Previous Match are commands; F3 is the view's own key, not a VS Code keybinding", async () => {
    const all = await vscode.commands.getCommands(true);
    const pkg = vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope")!.packageJSON;
    const keys = pkg.contributes.keybindings as { command: string; key: string }[];
    for (const command of ["jsonScope.nextMatch", "jsonScope.previousMatch"]) {
      assert.ok(all.includes(command), `${command} registered`);
      // VS Code also hands keys pressed in the view to its keybindings: a binding would step twice, and take F3 elsewhere.
      assert.ok(!keys.some((b) => b.command === command), `${command} has no keybinding`);
    }
  }],
  ["shortcut help: Keyboard Shortcuts is a command without a keybinding (? is the view's own key), sent to the view", async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes("jsonScope.showShortcuts"), "registered");
    const pkg = vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope")!.packageJSON;
    const cmd = (pkg.contributes.commands as { command: string; title: string; category: string }[]).find((c) => c.command === "jsonScope.showShortcuts");
    assert.deepStrictEqual(cmd && [cmd.title, cmd.category], ["Keyboard Shortcuts", "JSON Scope"]);
    assert.ok(!(pkg.contributes.keybindings as { command: string }[]).some((b) => b.command === "jsonScope.showShortcuts"), "no keybinding");
    const { p } = await openDoc(tempFile("help.json", smallJson()));
    const posted: unknown[] = [], post = p.post;
    p.post = (m: unknown, panel: unknown) => { posted.push(m); return post.call(p, m, panel); };
    try {
      await vscode.commands.executeCommand("jsonScope.showShortcuts");
      assert.deepStrictEqual(posted, [{ t: "command", name: "shortcuts" }]);
    } finally { p.post = post; }
  }],
  ["export CSV: the command in a table writes the shown rows to the file picked, with a BOM", async () => {
    const pkg = vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope")!.packageJSON;
    const cmd = (pkg.contributes.commands as { command: string; title: string }[]).find((c) => c.command === "jsonScope.exportCsv");
    assert.strictEqual(cmd?.title, "Export Table as CSV");
    const uri = tempFile("people.json", '[{"name": "Zoë", "note": "a \\"quoted\\", text"}, {"name": "Bo", "n": 12345678901234567890}]'); // n: past float precision
    const target = vscode.Uri.file(path.join(path.dirname(uri.fsPath), "out.csv"));
    const { p } = await openDoc(uri); // an array of objects opens as a table
    const keep = p.csvPrompt.saveAs;
    let suggested: vscode.Uri | undefined;
    p.csvPrompt.saveAs = async (s: vscode.Uri) => { suggested = s; return target; };
    try {
      await waitFor(async () => {
        await vscode.commands.executeCommand("jsonScope.exportCsv");
        await new Promise((r) => setTimeout(r, 300));
        return fs.existsSync(target.fsPath);
      }, "the CSV to be written");
      assert.strictEqual(path.basename(suggested!.fsPath), "people-table.csv");
      assert.strictEqual(fs.readFileSync(target.fsPath, "utf8"), '﻿name,note,n\r\nZoë,"a ""quoted"", text",\r\nBo,,12345678901234567890\r\n');
    } finally { p.csvPrompt.saveAs = keep; }
  }],
  ["jsonc: .jsonc and .json5 have the open entries", async () => {
    const pkg = vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope")!.packageJSON;
    const viewer = (pkg.contributes.customEditors as { viewType: string; selector: { filenamePattern: string }[] }[]).find((e) => e.viewType === "jsonScope.viewer")!;
    for (const ext of ["jsonc", "json5"]) {
      assert.ok(viewer.selector.some((s) => s.filenamePattern === `*.${ext}`), `viewer selector has *.${ext}`);
      for (const menu of ["editor/title", "explorer/context"]) {
        const when = (pkg.contributes.menus[menu] as { command: string; when: string }[]).find((m) => m.command === "jsonScope.openWith")!.when;
        const re = new RegExp(/resourceExtname =~ \/(.+?)\/(?: |$)/.exec(when)![1].replace(/\\\\/g, "\\"));
        assert.ok(re.test(`.${ext}`), `${menu} offers Open in JSON Scope for .${ext}`);
      }
    }
  }],
  ["reformat: commands are registered and shown only in JSON Scope editors", async () => {
    const all = await vscode.commands.getCommands(true);
    const pkg = vscode.extensions.all.find((e) => e.packageJSON.name === "json-scope")!.packageJSON;
    const palette = pkg.contributes.menus.commandPalette as { command: string; when?: string }[];
    const title = pkg.contributes.menus["editor/title"] as { command: string; when?: string }[];
    for (const c of ["format", "minify", "sortKeys"].map((n) => `jsonScope.${n}`)) {
      assert.ok(all.includes(c), `${c} is registered`);
      assert.ok(palette.some((m) => m.command === c && m.when?.includes("activeCustomEditorId")), `${c} in the palette for JSON Scope`);
      assert.ok(title.some((m) => m.command === c), `${c} in the editor's ... menu`);
    }
  }],
];

/** Records what the provider posts to webviews (undo with `delete p.post`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function spy(p: any): any[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const posted: any[] = [], post = p.post.bind(p);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  p.post = (m: any, panel: any) => { posted.push(m); return post(m, panel); };
  return posted;
}

export async function run(): Promise<void> {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ ${name}\n`, err);
    }
  }
  console.log(`${tests.length - failed} passing, ${failed} failing`);
  if (failed) throw new Error(`${failed} integration test(s) failed`);
}
