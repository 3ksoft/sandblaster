// Run with tools/frames.ts --eval on the Pixels page at the default baseline.
(async () => {
	const form = document.querySelector(".pixels form");
	const snap = form.querySelector("#snap");
	const results = [];
	for (const sample of ["TTSDFEZMNOPQRST", "Zażółć gęślą jaźń."]) {
		form.querySelector("input").value = sample;
		for (const dpr of [1,2,3]) {
			form.querySelector("#density").value = dpr;
			for (const mode of ["none","uniform","vertical"]) {
				snap.value = mode;
				for (const optical of [false,true]) {
					form.querySelector("#optical").checked = optical;
					await snap.onchange();
					if (window.pixelError) throw Error(window.pixelError);
					const { rows } = window.pixelReport;
					const sum = key => rows.reduce((a,r) => a+r[key],0);
					results.push({
						font:window.pixelReport.font,sample,dpr,mode,optical,
						mean: sum("mean") / rows.length,
						ink: sum("slugInk") / sum("canvasInk"),
						sizes: rows.map(r => +r.mean.toFixed(2)),
					});
				}
			}
		}
	}
	return results;
})()
