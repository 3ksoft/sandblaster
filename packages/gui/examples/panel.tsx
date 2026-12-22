/** @jsxImportSource #gui */
// The tuning panel of the demos. This file and list.tsx also compile with scriptc.
export interface PanelState { draft: number; applied: number; theme: number }
export function initialState(): PanelState {
	return { draft: 9.8, applied: 9.8, theme: 0 };
}

const row = "flex items-center justify-between gap-2";
const button = "items-center justify-center text-sm min-w-16 px-3 h-9 rounded-md bg-accent text-white hover:bg-blue-600 active:bg-blue-700";

// The thumb is centered on the end of the filled part, so the track is inset by half of its width.
function Slider({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
	return <div class="h-8 px-2" onDrag={at =>
		onChange(Math.round(10 * max * Math.min(1, Math.max(0, at.x / at.width))) / 10)}>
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

export function Panel({ state }: { state: PanelState }) {
	return <div class="flex items-center justify-center p-8">
		<div class="flex-col w-full max-w-96 p-4 gap-4 rounded-xl border border-muted bg-surface">
			<div class={row}>
				<span class="text-lg font-bold text-primary">Simulation</span>
				<button key="theme" onPress={() => { state.theme = state.theme ? 0 : 1; }}
					class="items-center justify-center w-16 h-7 rounded-full text-xs bg-track text-primary hover:bg-accent hover:text-white">
					{state.theme ? "Dark" : "Light"}
				</button>
			</div>
			<div class="flex-col gap-1">
				<div class={row}>
					<span class="text-sm text-primary">Gravity</span>
					<span class="text-sm text-primary">{state.draft.toFixed(1)}</span>
				</div>
				<Slider key="gravity" value={state.draft} max={20} onChange={value => { state.draft = value; }} />
				<div class={row}>
					<span class="text-xs text-secondary">0</span>
					<span class="text-xs text-secondary">20</span>
				</div>
			</div>
			<div class="h-px bg-track" />
			<div class="flex items-center gap-2">
				<span class="grow text-xs text-secondary">Applied {state.applied.toFixed(1)}</span>
				<button key="reset" class={button} onPress={() => { state.draft = 9.8; }}>Reset</button>
				<button key="apply" class={button} onPress={() => { state.applied = state.draft; }}>Apply</button>
			</div>
		</div>
	</div>;
}
