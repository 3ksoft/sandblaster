import { scope } from "arktype";
import { wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../src";

// Compatibility spike based on Salina's real mpmClearGrid pipeline. The full
// migration will import these definitions from @sandblaster/schema once GPU
// bindings and shader metadata no longer live in that schema.
const $ = scope({
	...wgsl.import(),
	MpmGridNode: {
		mass: "au32",
		velX: "au32",
		velY: "au32",
		gas_mass: "au32",
		gas_velX: "au32",
		gas_velY: "au32",
		temp: "au32",
		temp_next: "au32",
		heat_capacity: "au32",
		steam: "au32",
		oxygen: "au32",
		methane: "au32",
		co: "au32",
	},
});

export function defineSalinaClearGrid(existingBuffer: GPUBuffer, count: number) {
	const engine = Sandblaster.create($);
	const invocation = engine.type({ id: "global_invocation_id" });
	const mpmGrid = engine.buffer(engine.type("MpmGridNode"), {
		label: "mpm_grid",
		buffer: existingBuffer,
		count,
	});
	const clearGrid = engine.compute({
		label: "mpmClearGrid",
		resources: {
			mpm_grid: { resource: mpmGrid, group: 2 },
		},
		compute: {
			entryPoint: "mpmClearGrid",
			params: invocation,
			workgroupSize: 64,
			code: /* wgsl */ `
let idx = id.x;
if (idx >= arrayLength(&mpm_grid)) { return; }
atomicStore(&mpm_grid[idx].mass, 0u);
atomicStore(&mpm_grid[idx].velX, 0u);
atomicStore(&mpm_grid[idx].velY, 0u);
atomicStore(&mpm_grid[idx].gas_mass, 0u);
atomicStore(&mpm_grid[idx].gas_velX, 0u);
atomicStore(&mpm_grid[idx].gas_velY, 0u);
atomicStore(&mpm_grid[idx].temp, 0u);
atomicStore(&mpm_grid[idx].temp_next, 0u);
atomicStore(&mpm_grid[idx].heat_capacity, 0u);
atomicStore(&mpm_grid[idx].steam, 0u);
atomicStore(&mpm_grid[idx].oxygen, 0u);
atomicStore(&mpm_grid[idx].methane, 0u);`,
		},
	});

	return { engine, clearGrid, mpmGrid };
}
