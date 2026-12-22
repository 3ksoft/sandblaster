import { expect, test } from "bun:test";
import { collectClasses } from "../src/compiler/collect.js";
import { compileSheet } from "../src/compiler/index.js";

test("classes come from literals, conditions and constants, also in branches not taken", () => {
	const source = `
		const base = "p-1", big = wide ? "p-2" : ("p-3");
		export const shared = "p-4";
		export const View = () => <div class="p-5">
			{open && <Item class={on ? base : off ? big : undefined} />}
			{list.map(i => <span class={shared} title="p-6">{"p-7"}</span>)}
		</div>;`;
	expect(collectClasses(source, "a.tsx")).toEqual(["p-5", "p-1", "p-2", "p-3", "p-4"]);
});

test("class strings unknown at build time are errors with a position", () => {
	for (const value of ["{`p-${n}`}", "{base + \" p-1\"}", "{props.class}", "{missing}", "{1}", ""])
		expect(() => collectClasses(`let base = "p-1";\nconst a = <div class${value && "=" + value} />;`, "a.tsx"))
			.toThrow('a.tsx:2: "class" must be');
	expect(() => collectClasses("<div", "a.tsx")).toThrow("a.tsx: ");
});

test("a sheet has each class string once, and the empty one", () => {
	const sheet = compileSheet(["p-1", "p-2", "p-1"]);
	expect(sheet.classes).toEqual(["", "p-1", "p-2"]);
	expect(sheet.compiled.indices).toEqual([0, 1, 2]);
});
