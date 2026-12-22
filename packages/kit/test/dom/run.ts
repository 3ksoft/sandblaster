// Checks src/tuning/dom.ts with real input in Chromium: bun run dom
import { checkPages } from "../../../../tools/pageCheck.js";

const here = import.meta.dirname;
await checkPages(here + "/../..", { panel: { page: "", ready: "!!window.kit", scripts: [here + "/panel.js"] } });
