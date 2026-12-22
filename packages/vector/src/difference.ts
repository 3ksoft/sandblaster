// Compare alpha coverage directly, before compositing onto a background.
// Warm pixels have more coverage in Canvas, cool pixels in Slug.
export function difference(canvas: Uint8ClampedArray, slug: Uint8ClampedArray) {
	if (canvas.length !== slug.length || canvas.length % 4) throw Error("Image dimensions differ");
	const pixels = new Uint8ClampedArray(canvas.length);
	let active = 0, changed = 0, sum = 0, max = 0, above32 = 0;
	let canvasInk = 0, slugInk = 0;
	for (let i = 3; i < pixels.length; i += 4) {
		const a = canvas[i]!, b = slug[i]!;
		if (!a && !b) continue;
		active++;
		canvasInk += a;
		slugInk += b;
		const delta = Math.abs(a-b);
		if (!delta) continue;
		changed++;
		sum += delta;
		max = Math.max(max,delta);
		if (delta > 32) above32++;
		pixels.set(a > b ? [235,66,21,delta] : [25,61,232,delta], i-3);
	}
	if (!canvasInk || !slugInk) throw Error("Missing rendered text");
	return { pixels, stats: { active, changed, above32, max, mean: sum/active, canvasInk, slugInk } };
}
