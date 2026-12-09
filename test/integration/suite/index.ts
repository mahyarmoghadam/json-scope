import * as assert from "node:assert";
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
];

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
