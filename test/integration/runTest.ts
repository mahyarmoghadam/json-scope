import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const root = path.resolve(__dirname, "../../..");
  await runTests({
    version: process.env.VSCODE_TEST_VERSION || "stable",
    extensionDevelopmentPath: root,
    extensionTestsPath: path.resolve(__dirname, "suite/index"),
    launchArgs: [path.join(root, "test/fixtures"), "--disable-extensions"],
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
