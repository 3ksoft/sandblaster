// Single expression for tools/frames.ts --eval. Compare on opaque white.
(async () => {
	const cpu = document.querySelector("#cpu");
	const gpu = document.querySelector("#gpu");
	const scratch = document.createElement("canvas");
	scratch.width = cpu.width;
	scratch.height = cpu.height;
	const ctx = scratch.getContext("2d", { willReadFrequently: true });
	function pixels(source) {
		ctx.fillStyle = "white";
		ctx.fillRect(0,0,cpu.width,cpu.height);
		ctx.drawImage(source,0,0);
		return ctx.getImageData(0,0,cpu.width,cpu.height).data;
	}
	const results = [];
	for (const button of document.querySelectorAll("#samples button")) {
		button.click();
		const snapshot = new Image();
		snapshot.src = await new Promise(resolve => requestAnimationFrame(() => {
			window.draw();
			resolve(gpu.toDataURL());
		}));
		await snapshot.decode();
		if (cpu.width !== gpu.width || cpu.height !== gpu.height) throw Error("Viewport mismatch");
		const a = pixels(cpu), b = pixels(snapshot);
		let count = 0, sum = 0, above30 = 0;
		for (let i = 0; i < a.length; i += 4) {
			if (a[i]+a[i+1]+a[i+2]+b[i]+b[i+1]+b[i+2] === 6*255) continue;
			const error = (Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]))/3;
			count++;
			sum += error;
			if (error > 30) above30++;
		}
		if (!count) throw Error("Empty sample");
		results.push({ name: button.textContent, count, meanError: sum/count, above30 });
	}
	if (!results.length) throw Error("Open the SVG gallery first");
	return results;
})()
