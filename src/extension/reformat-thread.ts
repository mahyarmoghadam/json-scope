import { parentPort } from "node:worker_threads";
import { reformatText } from "../core/format";

// Format, Minify and Sort Keys run here, off the extension host: seconds on a file of hundreds of MB.
parentPort!.on("message", (m: Parameters<typeof reformatText>) => {
  try {
    parentPort!.postMessage({ text: reformatText(...m) });
  } catch (err) {
    // RangeError: the result is longer than the longest string V8 can make (about 512 M characters).
    parentPort!.postMessage({ error: err instanceof RangeError ? "The result would be too large." : err instanceof Error ? err.message : String(err) });
  }
});
