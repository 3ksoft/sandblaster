/** @jsxImportSource #gui */
// The tuning panel of the demos. This file and list.tsx also compile with scriptc.
export interface PanelState { draft: number; applied: number; solver: string; theme: number }
export function initialState(): PanelState {
	return { draft: 9.8, applied: 9.8, solver: "Verlet", theme: 0 };
}
const solvers = ["Euler", "Verlet", "Runge-Kutta 4", "XPBD"];

const row = "flex items-center justify-between gap-2";
const button = "items-center justify-center text-sm min-w-16 px-3 h-9 rounded-md bg-accent text-white hover:bg-blue-600 active:bg-blue-700 focus:ring-2 ring-primary";

// The thumb is centered on the end of the filled part, so the track is inset by half of its width.
function Slider({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
	const change = (to: number) => onChange(Math.round(10 * Math.min(max, Math.max(0, to))) / 10);
	return <div class="h-8 px-2 rounded-md focus:ring-2 ring-primary" onDrag={at => change(max * at.x / at.width)}
		onNav={nav => {
			if (nav !== "left" && nav !== "right") return false;
			change(value + (nav === "left" ? -0.1 : 0.1));
			return true;
		}}>
		<div class="relative grow">
			<div class="absolute inset-0 items-center"><div class="w-full h-1.5 rounded-full bg-track" /></div>
			<div class="relative items-center" style={{ grow: value }}>
				<div class="w-full h-1.5 rounded-full bg-accent" />
				<div class="absolute -right-2 top-2 size-4 items-center justify-center rounded-full bg-accent">
					<div class="size-1.5 rounded-full bg-white" />
				</div>
			</div>
			<div style={{ grow: max - value }} />
		</div>
	</div>;
}

function format(value: number) { return String(Number(value.toPrecision(5))); }

// Text that is not a number brings the old value back.
function NumberField({ value, onChange }: { value: number; onChange: (value: number) => void }) {
	return <input value={format(value)}
		class="w-20 h-7 px-2 rounded-md border border-muted bg-track text-sm text-right text-primary hover:border-accent focus:ring-2 ring-primary"
		onCommit={text => {
			const number = Number(text.replace(",", "."));
			if (text.trim() !== "" && Number.isFinite(number)) onChange(number);
		}} />;
}

// The open list belongs to the engine. The current option takes focus, and with it the list
// scrolls to that option.
function Select({ value, options, onChange }: { value: string; options: string[]; onChange: (value: string) => void }) {
	return <button popup={() =>
		<div class="flex-col top-1 max-h-48 p-1 rounded-md border border-muted bg-surface overflow-scroll">
			{options.map(option => <button key={option} autofocus={option === value} onPress={() => onChange(option)}
				class="shrink-0 items-center h-7 px-2 rounded text-sm text-primary focus:bg-accent focus:text-white">{option}</button>)}
		</div>}
		class="items-center justify-between gap-2 w-40 h-7 px-2 rounded-md border border-muted bg-track hover:border-accent focus:ring-2 ring-primary">
		<span class="text-sm text-primary whitespace-nowrap overflow-hidden">{value}</span>
		<div class="shrink-0 flex-col items-center">
			<div class="w-2 h-px bg-secondary" />
			<div class="w-1.5 h-px bg-secondary" />
			<div class="w-1 h-px bg-secondary" />
			<div class="w-0.5 h-px bg-secondary" />
		</div>
	</button>;
}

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
