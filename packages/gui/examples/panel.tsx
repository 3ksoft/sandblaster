/** @jsxImportSource #gui */
// The panel that the demos share with reference.html. The examples also compile with scriptc.
import { format, NumberField, Select, Slider } from "./controls.js";

export interface PanelState { draft: number; applied: number; solver: string; theme: number }
export function initialState(): PanelState {
	return { draft: 9.8, applied: 9.8, solver: "Verlet", theme: 0 };
}
export const solvers = ["Euler", "Verlet", "Runge-Kutta 4", "XPBD"];

const row = "flex items-center justify-between gap-2";
const button = "items-center justify-center text-sm min-w-16 px-3 h-9 rounded-md bg-accent text-white hover:bg-blue-600 active:bg-blue-700 focus:ring-2 ring-primary";

export function Panel({ state }: { state: PanelState }) {
	return <div class="flex items-center justify-center p-8">
		<div class="flex-col w-full max-w-96 p-4 gap-4 rounded-xl border border-muted bg-surface">
			<div class={row}>
				<span class="text-lg font-bold text-primary">Simulation</span>
				<button key="theme" onPress={() => { state.theme = state.theme ? 0 : 1; }}
					class="items-center justify-center w-16 h-7 rounded-full text-xs bg-track text-primary hover:bg-accent hover:text-white focus:ring-2 ring-primary">
					{state.theme ? "Dark" : "Light"}
				</button>
			</div>
			<div class="flex-col gap-1">
				<div class={row}>
					<span class="text-sm text-primary">Gravity</span>
					<NumberField key="number" value={state.draft} onChange={value => { state.draft = Math.min(20, Math.max(0, value)); }} />
				</div>
				<Slider key="gravity" value={state.draft} max={20} onChange={value => { state.draft = value; }} />
				<div class={row}>
					<span class="text-xs text-secondary">0</span>
					<span class="text-xs text-secondary">20</span>
				</div>
			</div>
			<div class={row}>
				<span class="text-sm text-primary">Solver</span>
				<Select key="solver" value={state.solver} options={solvers} onChange={value => { state.solver = value; }} />
			</div>
			<div class="h-px bg-track" />
			<div class="flex items-center gap-2">
				<span class="grow text-xs text-secondary">Applied {format(state.applied)}</span>
				<button key="reset" class={button} onPress={() => { state.draft = 9.8; }}>Reset</button>
				<button key="apply" class={button} onPress={() => { state.applied = state.draft; }}>Apply</button>
			</div>
		</div>
	</div>;
}
