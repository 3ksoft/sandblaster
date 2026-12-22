import type { FontInfo } from "./font";
import { layout, TextEngine, type Caret } from "./text";
import { createRenderer } from "./renderer";
import type { SvgInfo } from "./svg";

const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const cpu = el("cpu") as HTMLCanvasElement;
const gpu = el("gpu") as HTMLCanvasElement;
const ctx = cpu.getContext("2d")!;
const text = el("text") as HTMLTextAreaElement;
const wrap = input("wrap");
const kern = input("kern");
const size = input("size");
const zoom = input("zoom");
const angle = input("angle");
const guides = input("guides");

async function main() {
	const params = new URLSearchParams(location.search);
	const selector = el("typeface") as HTMLSelectElement;
	const intel = params.get("font") === "intel";
	selector.value = intel ? "intel" : "dejavu";
	const variant = el("variant") as HTMLSelectElement;
	variant.value = params.get("style") ?? "regular";
	if (!variant.value) variant.value = "regular";
	const face = {
		name: selector.selectedOptions[0]!.text+" "+variant.selectedOptions[0]!.text,
		dir: (intel ? "/generated/intel/" : "/generated/") + (variant.value === "regular" ? "" : variant.value+"/"),
	};
	selector.onchange = variant.onchange = () => {
		params.set("font",selector.value);
		params.set("style",variant.value);
		if (!params.has("pixels") && !params.has("bench")) {
			params.set("sample",text.value);
			for (const control of [size,zoom,angle]) params.set(control.id,control.value);
			params.set("guides",String(guides.checked));
			params.set("kern",String(kern.checked));
			params.set("wrap",String(wrap.checked));
		}
		location.search = params.toString();
	};
	const active = params.has("bench") ? "/?bench" : params.has("svg") ? "/?svg" : params.has("pixels") ? "/?pixels" : "/";
	for (const link of document.querySelectorAll<HTMLAnchorElement>("nav a")) {
		if (link.getAttribute("href") === active) link.setAttribute("aria-current","page");
		if (intel) link.search += link.search ? "&font=intel" : "?font=intel";
		if (variant.value !== "regular") link.search += (link.search ? "&" : "?")+"style="+variant.value;
	}
	if (params.has("bench")) {
		const { benchmark } = await import("./benchmark");
		return benchmark(face);
	}
	const svg = params.has("svg");
	el("faces").hidden = svg;
	el("detail").textContent = face.name;
	const pixels = params.has("pixels") && !svg;
	const prefix = svg ? "/generated/svg" : face.dir+"font";
	const [info, binary]: [FontInfo | SvgInfo, ArrayBuffer] = await Promise.all([
		fetch(prefix+".json").then(r => r.json()),
		fetch(prefix+".bin").then(r => r.arrayBuffer()),
	]);
	if (!svg) document.fonts.add(await new FontFace("Specimen", `url(${face.dir}reference.ttf)`).load());
	if (pixels && "glyphs" in info) {
		const { comparePixels } = await import("./pixels");
		return comparePixels(info, binary, face, params);
	}
	let renderer: Awaited<ReturnType<typeof createRenderer>> | undefined;
	try {
		renderer = await createRenderer(gpu, info, binary);
		el("status").className = "ready";
		el("status").textContent = "WebGPU active";
	} catch (e) {
		console.error(e);
		el("status").textContent = "WebGPU unavailable";
		el("timing").textContent = "Canvas only";
	}
	const font = "glyphs" in info ? info : undefined;
	const engine = font && new TextEngine(font);
	let caret: Caret | undefined;
	let run: ReturnType<typeof layout>;
	function updateText() {
		if (!engine) return;
		caret = undefined;
		try {
			const limit = wrap.checked ? Math.max(1,cpu.clientWidth-48)/scale() : Infinity;
			run = engine.layout(text.value,1,limit,kern.checked);
			el("error").textContent = "";
		} catch (e) {
			el("error").textContent = String(e);
			run = engine.layout("",1);
		}
		renderer?.setShapes(run.items.map(({glyph, x, y, offsetX, offsetY}) => ({
			...glyph, x: x+offsetX-run.width/2, y: run.height/2-y-offsetY, color: 0x1b1a17ff, evenOdd: false,
		})));
		el("metrics").textContent = `${run.lines.length} ${run.lines.length === 1 ? "line" : "lines"} · ${(run.width*+size.value).toFixed(2)} px wide`;
		el("total").textContent = String(run.items.length);
	}
	const initialSize = () => font ? Math.min(68, Math.floor(cpu.clientWidth * 0.88 / layout(font, text.defaultValue).width)) : 160;
	size.value = String(initialSize());
	if (font) {
		text.value = params.get("sample")?.slice(0,1024) ?? text.value;
		kern.checked = params.get("kern") !== "false";
		wrap.checked = params.get("wrap") === "true";
		for (const control of [size,zoom,angle]) control.value = params.get(control.id) ?? control.value;
		guides.checked = params.get("guides") !== "false";
	}
	const scale = () => (svg ? Math.min(cpu.clientWidth, cpu.clientHeight) * 0.94 : +size.value) * +zoom.value;
	let image: HTMLImageElement | undefined;
	let revision = 0;
	function draw() {
		const dpr = devicePixelRatio;
		const px = scale();
		const rad = +angle.value * Math.PI / 180;
		for (const canvas of [cpu, gpu]) {
			const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
			if (canvas.width !== w) canvas.width = w;
			if (canvas.height !== h) canvas.height = h;
		}
		document.body.classList.toggle("show", guides.checked);
		document.body.style.setProperty("--angle", angle.value + "deg");
		const baseline = font ? font.ascent-run.height/2 : 0.5;
		document.body.style.setProperty("--baseline", px * baseline + "px");
		document.body.style.setProperty("--cap", px * (font ? font.capHeight-baseline : 0.5) + "px");
		paintCaret();
		el("sizeVal").textContent = size.value + " px";
		el("zoomVal").textContent = (+zoom.value).toFixed(2) + "×";
		el("angleVal").textContent = angle.value + "°";
		el("ratio").textContent = dpr + "×";
		ctx.clearRect(0, 0, cpu.width, cpu.height);
		ctx.save();
		ctx.translate(cpu.width / 2, cpu.height / 2);
		ctx.rotate(rad);
		if (image) {
			const side = px * dpr;
			ctx.drawImage(image, -side/2, -side/2, side, side);
		} else if (font) {
			ctx.scale(dpr * +zoom.value, dpr * +zoom.value);
			ctx.fillStyle = "#1b1a17";
			ctx.font = size.value + "px Specimen";
			for (const { char, x, y, offsetX, offsetY } of run.items)
				ctx.fillText(char, (x+offsetX-run.width/2)*+size.value, (y+offsetY-run.height/2)*+size.value);
		}
		ctx.restore();

		const id = ++revision;
		if (!renderer) return;
		const slug = renderer;
		if (!slug.timed) {
			el("timing").textContent = "GPU timing unavailable";
			slug.draw(px * dpr, rad);
			return;
		}
		let samples = 0, sum = 0;
		function frame() {
			if (id !== revision) return;
			slug.draw(px * dpr, rad, ns => {
				if (id !== revision) return;
				sum += ns;
				if (++samples === 24)
					el("timing").textContent = sum ? "GPU avg " + (sum / samples / 1000).toFixed(1) + " µs" : "Below timer resolution";
			});
			if (samples < 24) requestAnimationFrame(frame);
		}
		el("timing").textContent = "Measuring…";
		frame();
	}
	function refresh() { updateText(); draw(); }
	function paintCaret() {
		for (const marker of document.querySelectorAll(".caret")) marker.remove();
		if (!engine || !caret) return;
		const rect = engine.caretRect(run,caret);
		for (const canvas of [cpu,gpu]) {
			const marker = document.createElement("span");
			marker.className = "caret";
			marker.style.height = rect.height*scale()+"px";
			marker.style.transform = `rotate(${angle.value}deg) translate(${(rect.x-run.width/2)*scale()}px,${(rect.y-run.height/2)*scale()}px)`;
			canvas.parentElement!.append(marker);
		}
	}
	if (engine) for (const canvas of [cpu,gpu]) {
		canvas.style.cursor = "text";
		canvas.onclick = event => {
			const rad = +angle.value*Math.PI/180;
			const x = (event.offsetX-canvas.clientWidth/2)/scale();
			const y = (event.offsetY-canvas.clientHeight/2)/scale();
			caret = engine.hitTest(run,x*Math.cos(rad)+y*Math.sin(rad)+run.width/2,
				y*Math.cos(rad)-x*Math.sin(rad)+run.height/2);
			text.focus({preventScroll:true});
			text.setSelectionRange(caret.offset,caret.offset);
			paintCaret();
		};
	}
	function syncCaret() {
		if (!engine || !run || el("error").textContent) return;
		const offset = text.selectionStart;
		const line = run.lines.findLastIndex(row => row.start <= offset);
		if (caret?.offset !== offset) caret = {line,offset};
		paintCaret();
	}
	text.oninput = () => { refresh(); syncCaret(); };
	text.onkeyup = text.onclick = syncCaret;
	for (const control of [size,zoom,kern,wrap]) control.oninput = refresh;
	for (const control of [angle,guides]) control.oninput = draw;
	for (const button of document.querySelectorAll<HTMLButtonElement>(".choices button"))
		button.onclick = () => { text.value = button.textContent!; refresh(); };
	el("paragraph").onclick = () => {
		text.value = "AVATAR · To WA · Zażółć gęślą jaźń. Wielka żaba wędruje przez łąkę. ".repeat(3).trim();
		size.value = "24";
		zoom.value = "1";
		wrap.checked = true;
		guides.checked = false;
		refresh();
	};
	el("reset").onclick = () => {
		text.value = text.defaultValue;
		size.value = String(initialSize());
		zoom.value = "1";
		angle.value = "0";
		guides.checked = !svg;
		wrap.checked = false;
		kern.checked = true;
		refresh();
	};
	if ("samples" in info) {
		el("typography").hidden = true;
		el("gallery").hidden = false;
		el("reference").textContent = "Native SVG";
		el("kind").textContent = "Layers";
		el("unit").textContent = "Segments";
		guides.checked = false;
		const buttons = await Promise.all(info.samples.map(async sample => {
			const button = document.createElement("button");
			button.disabled = true;
			const thumb = new Image();
			thumb.src = sample.url;
			thumb.alt = "";
			button.append(thumb, sample.name);
			el("samples").append(button);
			button.onclick = () => {
				for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
				image = thumb;
				el("feature").textContent = sample.feature;
				el("title").textContent = sample.name;
				el("detail").textContent = String(sample.layers.length);
				el("total").textContent = String(sample.curves);
				params.set("svg",sample.name.toLowerCase());
				history.replaceState(null,"","?"+params.toString());
				renderer?.setShapes(sample.layers.map(layer => ({ ...layer, x: 0, y: 0 })));
				draw();
			};
			await thumb.decode();
			return button;
		}));
		for (const button of buttons) button.disabled = false;
		const index = info.samples.findIndex(sample => sample.name.toLowerCase() === params.get("svg"));
		buttons[Math.max(0,index)]!.click();
	} else refresh();
	new ResizeObserver(refresh).observe(cpu);
	window.addEventListener("resize", refresh);
	// Repaint on the capture frame without restarting the timing sample.
	Object.assign(window, { draw: () => renderer?.draw(scale() * devicePixelRatio, +angle.value * Math.PI / 180) });
}
main().catch(e => { el("status").textContent = String(e); console.error(e); });
