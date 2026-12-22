import { difference } from "./difference";
import { snapScale, type FontInfo } from "./font";
import { layout } from "./text";
import { createRenderer } from "./renderer";

function surface(width: number, height: number) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	return canvas.getContext("2d", { willReadFrequently:true })!;
}

export async function comparePixels(font: FontInfo, binary: ArrayBuffer, face: { name: string; dir: string }, params: URLSearchParams) {
	const main = document.querySelector("main")!;
	main.className = "pixels";
	main.innerHTML = `
		<div class="intro"><h1>Pixel comparison</h1>
		<form><input aria-label="Sample text" maxlength="48" value="Zażółć gęślą jaźń.">
		<select aria-label="Canvas reference" id="method"><option value="fillText">Canvas · fillText</option><option value="path">Canvas · Path2D</option></select>
		<select aria-label="Pixel ratio" id="density"><option value="1">DPR 1</option><option value="2">DPR 2</option><option value="3">DPR 3</option></select>
		<select aria-label="Slug baseline shift in device pixels" id="shift">
			<option value="-0.5">Slug ↑ 0.5 px</option><option value="0" selected>Same baseline</option><option value="0.5">Slug ↓ 0.5 px</option>
		</select>
		<select aria-label="Magnification" id="mag"><option>1</option><option>2</option><option selected>3</option><option>4</option><option>6</option><option>8</option></select>
		<button>Compare</button>
		<div class="tuning">
			<label>Slug sizing <select id="snap"><option value="none">Original</option><option value="uniform">Snap cap height · X + Y</option><option value="vertical">Snap cap height · Y only</option></select></label>
			<label><input id="optical" type="checkbox"> Optical weight · √coverage</label>
			<button type="button" id="caps">TTSDFEZMNOPQRST</button>
			<button type="button" id="polish">Zażółć gęślą jaźń.</button>
		</div></form></div>
		<p>${face.name} · Alpha coverage 0–255 · <b class="warm">More in Canvas</b> / <b class="cool">More in Slug</b></p>
		<article><table><thead><tr><th>Size</th><th>Canvas 2D</th><th>Slug</th><th>Difference</th>
		<th title="Mean absolute alpha difference over the union of inked pixels">Mean |Δ|</th><th>Max |Δ|</th><th>|Δ| &gt; 32</th></tr></thead><tbody></tbody></table></article>
		<p id="inspect">Move over a pixel to inspect both rasterizers.</p>
		<small>Statistics exclude pixels transparent in both images. Zoom enlarges the original pixels.</small>`;
	const status = document.getElementById("status")!;
	const inspect = document.getElementById("inspect")!;
	const form = main.querySelector("form")!;
	const density = main.querySelector<HTMLSelectElement>("#density")!;
	const shift = main.querySelector<HTMLSelectElement>("#shift")!;
	const method = main.querySelector<HTMLSelectElement>("#method")!;
	const snap = main.querySelector<HTMLSelectElement>("#snap")!;
	const weight = main.querySelector<HTMLInputElement>("#optical")!;
	const sampleInput = form.querySelector("input")!;
	const capHeight = font.capHeight;
	const outlines: { units: number; paths: Record<string,string> } = await fetch(face.dir+"outlines.json").then(r => r.json());
	const mag = main.querySelector<HTMLSelectElement>("#mag")!;
	for (const opt of mag.options) opt.textContent = (opt.value = opt.textContent!) + "× zoom";
	const body = main.querySelector("tbody")!;
	const fields = form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>("button,input,select");
	const target = document.createElement("canvas");
	const renderer = await createRenderer(target,font,binary);
	status.textContent = "WebGPU active";
	status.className = "ready";
	snap.value = params.get("snap") ?? "none";
	if (!snap.value) snap.value = "none";
	weight.checked = params.has("optical");
	if (params.has("caps")) sampleInput.value = "TTSDFEZMNOPQRST";
	if (params.has("sample")) sampleInput.value = params.get("sample")!.slice(0,48);
	if (params.has("path")) method.value = "path";
	density.value = params.get("dpr") ?? "1";
	shift.value = params.get("shift") ?? "0";
	if (!density.value) density.value = "1";
	if (!shift.value) shift.value = "0";
	if (density.value !== "1") mag.value = "1";
	if (params.has("mag") && [...mag.options].some(o => o.value === params.get("mag"))) mag.value = params.get("mag")!;
	document.getElementById("faces")!.addEventListener("change", () => {
		params.set("sample",sampleInput.value);
		for (const [key,control] of [["dpr",density],["snap",snap],["shift",shift],["mag",mag]] as const)
			params.set(key,control.value);
		for (const [key,enabled] of [["path",method.value === "path"],["optical",weight.checked]] as const) {
			if (enabled) params.set(key,"");
			else params.delete(key);
		}
	}, {capture:true});
	const resize = () => {
		for (const canvas of body.querySelectorAll("canvas")) canvas.style.width = canvas.width * +mag.value + "px";
	};
	mag.onchange = resize;
	async function compare() {
		const sample = sampleInput.value;
		const optical = weight.checked;
		const dpr = Number(density.value);
		const shiftPx = Number(shift.value);
		Object.assign(window, { pixelReport: undefined, pixelError: undefined });
		body.replaceChildren();
		inspect.textContent = "Rendering…";
		for (const field of fields) field.disabled = true;
		try {
			const run = layout(font,sample);
			if (!run.items.some(item => item.glyph.bounds.length)) throw Error("Enter some visible text");
			const rows = [];
			for (const size of [6,7,8,9,10,11,11.5,12]) {
				const scale = size*dpr;
				const adjusted = snapScale(scale,capHeight,snap.value);
				const pad = 3*dpr;
				const baseline = pad + Math.ceil(scale);
				const w = target.width = Math.ceil(run.width*scale) + 2*pad;
				const h = target.height = baseline + Math.ceil(scale*0.35) + pad;
				const ref = surface(w,h), slug = surface(w,h), diff = surface(w,h);
				ref.fillStyle = "#1b1a17";
				ref.font = scale+"px Specimen";
				for (const {char,x} of run.items) {
					const left = pad+x*scale;
					if (method.value === "path") {
						const factor = scale/outlines.units;
						ref.setTransform(factor,0,0,-factor,left,baseline);
						ref.fill(new Path2D(outlines.paths[char]!));
					} else ref.fillText(char,left,baseline);
				}
				// Keep the original advances and baseline. Scale each outline
				// around the horizontal midpoint of its advance box.
				renderer.setShapes(run.items.map(({glyph,x}) => {
					const centered = (scale-adjusted.x) * glyph.advance/2;
					return {
						...glyph, x: (x*scale+pad-w/2+centered)/adjusted.x,
						y: (h/2-baseline-shiftPx)/adjusted.y, color: 0x1b1a17ff, evenOdd:false,
					};
				}));
				renderer.draw(adjusted.x,0,undefined,{scaleY:adjusted.y,optical});
				const image = new Image();
				image.src = target.toDataURL();
				await image.decode();
				slug.drawImage(image,0,0);
				const a = ref.getImageData(0,0,w,h).data, b = slug.getImageData(0,0,w,h).data;
				const {pixels,stats} = difference(a,b);
				diff.putImageData(new ImageData(pixels,w,h),0,0);
				rows.push({size,width:w,height:h,scale:adjusted,...stats});
				const row = body.insertRow();
				const label = row.insertCell();
				label.textContent = size+" px";
				label.title = "Cap height: " + (adjusted.y*capHeight).toFixed(2) + " device px";
				for (const {canvas} of [ref,slug,diff]) {
					row.insertCell().append(canvas);
					canvas.onpointermove = event => {
						const x = Math.floor(event.offsetX / +mag.value), y = Math.floor(event.offsetY / +mag.value);
						const i = 4*(y*w+x)+3;
						inspect.textContent = `${size} px · (${x}, ${y}) · Canvas ${a[i]} · Slug ${b[i]} · |Δ| ${Math.abs(a[i]!-b[i]!)}`;
					};
				}
				row.insertCell().textContent = stats.mean.toFixed(1);
				row.insertCell().textContent = String(stats.max);
				row.insertCell().textContent = (100*stats.above32/stats.active).toFixed(1)+"%";
			}
			resize();
			inspect.textContent = "Move over a pixel to inspect both rasterizers.";
			Object.assign(window, { pixelReport: { font:face.name,sample,dpr,shiftPx,method:method.value,snap:snap.value,optical,rows } });
		} catch (error) {
			inspect.textContent = String(error);
			Object.assign(window, { pixelError: String(error) });
		} finally {
			for (const field of fields) field.disabled = false;
		}
	}
	density.onchange = () => { mag.value = density.value === "1" ? "3" : "1"; void compare(); };
	shift.onchange = compare;
	method.onchange = compare;
	snap.onchange = weight.onchange = compare;
	for (const preset of form.querySelectorAll<HTMLButtonElement>(".tuning button")) {
		preset.onclick = () => { sampleInput.value = preset.textContent!; void compare(); };
	}
	form.onsubmit = event => { event.preventDefault(); void compare(); };
	await compare();
}
