import { build, context } from "esbuild";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";

const watch = process.argv.includes("--watch");
const common = { bundle: true, sourcemap: true, minify: !watch, logLevel: "info" };
const entries = [
  // mainFields: jsonc-parser's default (UMD) build loads its parts at run time, which a bundle cannot resolve; its ESM build bundles.
  { entryPoints: ["src/extension/extension.ts"], outfile: "dist/extension.js", format: "cjs", platform: "node", external: ["vscode"], mainFields: ["module", "main"] },
  { entryPoints: ["src/extension/reformat-thread.ts"], outfile: "dist/reformat.js", format: "cjs", platform: "node" },
  { entryPoints: ["src/webview/main.tsx"], outfile: "dist/webview.js", format: "iife", platform: "browser", jsx: "automatic", jsxImportSource: "preact" },
  { entryPoints: ["src/worker/worker.ts"], outfile: "dist/worker.js", format: "iife", platform: "browser" },
].filter((e) => existsSync(e.entryPoints[0])); // entries arrive in later tasks

mkdirSync("dist", { recursive: true });
for (const f of ["codicon.css", "codicon.ttf"]) copyFileSync(`node_modules/@vscode/codicons/dist/${f}`, `dist/${f}`);

for (const e of entries) {
  const opts = { ...common, ...e };
  if (watch) await (await context(opts)).watch();
  else await build(opts);
}
