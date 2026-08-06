import { scope } from "arktype";
import { wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../src";

const TOTAL_STEPS = 1 << 21;
const FIXED_SCALE = 1_000_000;

const $ = scope({
	...wgsl.import(),
	Result: {
		sumFixed: "au32 = 0",
	},
});

const engine = Sandblaster.create($);
const Result = engine.type("Result");
const Invocation = engine.type({
	id: "global_invocation_id",
});

const result = engine.buffer(Result, {
	label: "pi-result",
	value: { sumFixed: 0 },
	readback: true,
});

const pi = engine.compute({
	label: "pi",
	resources: {
		result,
	},
	compute: {
		params: Invocation,
		workgroupSize: 64,
		code: /* wgsl */ `
let i = id.x;
if (i >= ${TOTAL_STEPS}u) {
	return;
}

// Placeholder contribution for the architectural example.
// Replace with the Monte Carlo body from the existing PI test.
atomicAdd(&result.sumFixed, 1u);
`,
	},
});

await engine.compile();
engine.computePass((pass) => {
	pass.run(pi, { items: TOTAL_STEPS });
});

const value = await result.readback();
console.log(value, FIXED_SCALE);
