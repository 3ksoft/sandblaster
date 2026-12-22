// Checks src/host/browser.ts with real input in Chromium, in both policies: bun run host
import { checkPages } from "../../../../tools/pageCheck.js";

const here = import.meta.dirname;
const check = (name: string, query: string) =>
	({ page: "?scene=tuning" + query, ready: "!!window.gui", scripts: [here + "/page.js", `${here}/${name}.js`] });
await checkPages(here + "/../..", { overlay: check("overlay", "&input=overlay"), modal: check("modal", "") });
