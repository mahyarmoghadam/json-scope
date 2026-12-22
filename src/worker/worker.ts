import { createHandler } from "./handler";

// A CSV export's buffer is handed over, not copied.
const h = createHandler((m) => postMessage(m, m.t === "csv" ? [m.bytes.buffer as ArrayBuffer] : []));
onmessage = (e) => h(e.data);
