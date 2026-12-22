// Compiles the CPU half of the GUI with scriptc and compares its display lists with Bun's.
import { $ } from "bun";
import { styles } from "../examples/styles.js";

const packages = new URL("../..", import.meta.url).pathname;
const entry = import.meta.dir + "/core.ts", output = packages + "gui/dist/core";
await Bun.write(packages + "gui/dist/styles.json", JSON.stringify(styles));

await $`${packages}native/node_modules/.bin/scriptc build ${entry} -o ${output}`;
const [native, bun] = await Promise.all([$`${output} ${packages}`.text(), $`bun ${entry} ${packages}`.text()]);
const expected = bun.trim().split("\n"), actual = native.trim().split("\n");
const wrong = expected.findIndex((line, i) => line !== actual[i]);
if (wrong >= 0 || native !== bun) throw Error(`Display list ${wrong} differs from Bun's`);
console.log(expected.length + " display lists are identical in Bun and in the native build");
