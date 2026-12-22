import { TextEngine } from "../../vector/src/text.js";
import { initialState, panelBoxes, ids } from "./panel.js";
import { panelData } from "./styles.js";
import { Rect } from "../src/schema/index.js";

const dir = import.meta.dir;
const fonts = dir + "/../../vector/public/generated/intel/";
const engines = await Promise.all(["","bold/"].map(async path =>
	new TextEngine(await Bun.file(fonts+path+"font.json").json())));
const server = Bun.serve({
	hostname:"127.0.0.1", port:0,
	routes:{
		"/": () => new Response(Bun.file(dir+"/reference.html")),
		"/regular.ttf": () => new Response(Bun.file(fonts+"reference.ttf")),
		"/bold.ttf": () => new Response(Bun.file(fonts+"bold/reference.ttf")),
	},
});

// Read DOM geometry and line ends only after the actual fonts have loaded.
const inspect = `(async () => {
	await document.fonts.ready;
	const boxes = {};
	for (const element of document.querySelectorAll("[id]")) {
		const { x,y,width,height } = element.getBoundingClientRect();
		boxes[element.id] = { x,y,width,height };
	}
	const text = document.querySelector("#probe").firstChild;
	const range = document.createRange();
	const lines = [];
	let top;
	for (let i=0; i<text.length; i++) {
		range.setStart(text,i);
		range.setEnd(text,i+1);
		const y = range.getBoundingClientRect().top;
		if (y !== top) lines.push(i);
		top = y;
	}
	return { boxes, lines, text:text.data };
})()`;

try {
	for (const [width,height] of [[400,400],[760,500]] as const) {
		const panel = panelBoxes(panelData,width,height,(str,size,max,face) =>
			engines[face]!.measure(str,size,max),initialState());
		for (const scale of [1,2]) {
			const out = dir + "/../dist/reference-" + width + "-" + scale;
			const child = Bun.spawn(["bun",dir+"/../../../tools/frames.ts",server.url.href,
				"--out",out,"--size",width+"x"+height,"--scale",String(scale),
				"--wait","document.fonts.status === 'loaded'","--eval",inspect], { stdout:"ignore",stderr:"inherit" });
			if (await child.exited) throw Error("Reference capture failed");
			const { boxes,lines,text } = await Bun.file(out+"/result.json").json();
			let worst = 0;
			for (const [name,id] of Object.entries(ids)) {
				const actual = panel.list.find(b => b.id === id)!.rect;
				const expected = Rect.assert(boxes[name]);
				for (const field of ["x","y","width","height"] as const) {
					const delta = Math.abs(actual[field]-expected[field]);
					if (delta > 0.25) throw Error(name+"."+field+" "+actual[field]+" vs CSS "+expected[field]);
					worst = Math.max(worst,delta);
				}
			}
			const starts = engines[0]!.layout(text,14,width-200).lines.map(line => line.start);
			if (JSON.stringify(lines) !== JSON.stringify(starts)) throw Error("Line starts "+starts+" vs CSS "+lines);
			console.log(width,"DPR",scale,"max delta",worst.toFixed(3),"px, line starts",starts);
		}
	}
} finally {
	server.stop(true);
}
