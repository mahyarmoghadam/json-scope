import { createHandler } from "./handler";

const h = createHandler((m) => postMessage(m));
onmessage = (e) => h(e.data);
