/** @jsxImportSource #gui */
// A panel over a game, with the controls that the tuning panels of our games need.
import { Checkbox, Hint, NumberField, SearchField, Section, Select, Slider } from "./controls.js";
import { solvers } from "./panel.js";

export interface Setting {
	section: string;
	name: string;
	hint: string;
	value: number | boolean | string;
	initial: number | boolean | string;
	max: number;
}
export interface TuningState { filter: string; folded: string[]; settings: Setting[] }

export function tuningState(): TuningState {
	const setting = (section: string, name: string, value: number | boolean | string, max: number, hint: string): Setting =>
		({ section, name, hint, value, initial: value, max });
	return { filter: "", folded: ["camera"], settings: [
		setting("world", "gravity", 9.8, 20, "Pull towards the ground, in m/s²."),
		setting("world", "wind", 1.5, 10, "Constant force to the right. It moves loose objects, but not the player."),
		setting("world", "solver", "Verlet", 0, "How positions follow from forces. Takes effect after a restart."),
		setting("world", "paused", false, 0, "Stops the simulation, but not the drawing."),
		setting("player", "speed", 6, 12, "Top speed on flat ground."),
		setting("player", "jump", 4.2, 10, "Height of a full jump, in tiles."),
		setting("player", "doubleJump", true, 0, "Allows one more jump in the air."),
		setting("player", "coyoteTime", 0.1, 1, "For how long a jump still works after leaving a ledge."),
		setting("camera", "zoom", 1, 4, "Pixels per tile, relative to the default."),
		setting("camera", "follow", true, 0, "Keeps the player in the middle of the screen."),
		setting("camera", "shake", 2.5, 10, "Strength of the shake after an explosion."),
	] };
}

function Control({ setting }: { setting: Setting }) {
	const { value, max } = setting;
	const key = setting.name + " control";
	const change = (to: number | boolean | string) => { setting.value = to; };
	if (typeof value === "boolean") return <Checkbox key={key} value={value} onChange={change} />;
	if (typeof value === "string") return <Select key={key} value={value} options={solvers} onChange={change} />;
	// A number above the range extends it for good. A range that followed the value would shrink
	// under the pointer during a drag.
	return <div class="grow items-center gap-2">
		<Slider key={key} value={Math.max(0, value)} max={max} onChange={change} />
		<NumberField key={setting.name + " number"} value={value} onChange={to => {
			setting.max = Math.max(max, to);
			change(to);
		}} />
	</div>;
}

export function Tuning({ state }: { state: TuningState }) {
	const query = state.filter.trim().toLowerCase();
	const found = state.settings.filter(({ section, name }) => (section + "." + name).toLowerCase().includes(query));
	const sections = Array.from(new Set(found.map(({ section }) => section)));
	const toggle = (name: string) => {
		state.folded = state.folded.includes(name) ? state.folded.filter(other => other !== name) : [...state.folded, name];
	};
	return <div class="p-4">
		<div class="flex-col w-96 rounded-xl border border-muted bg-surface">
			<div class="shrink-0 px-3 pt-3 pb-2"><SearchField key="filter" value={state.filter} onChange={text => { state.filter = text; }} /></div>
			<div key="settings" class="flex-col grow px-3 pt-1 pb-2 gap-1 overflow-scroll">
				{sections.map(section => {
					const rows = found.filter(setting => setting.section === section);
					const changed = rows.filter(({ value, initial }) => value !== initial).length;
					return <Section key={section} title={section} note={changed ? `${changed} changed` : ""}
						open={query !== "" || !state.folded.includes(section)} onToggle={() => toggle(section)}>
						{rows.map(setting => <div key={setting.name} class="shrink-0 items-center gap-2 h-9 px-2"
							tooltip={() => <Hint title={section + "." + setting.name} text={setting.hint} />}>
							<span class={setting.value === setting.initial
								? "shrink-0 w-24 text-xs text-secondary"
								: "shrink-0 w-24 text-xs font-bold text-primary"}>{setting.name}</span>
							<Control setting={setting} />
						</div>)}
					</Section>;
				})}
				{sections.length === 0 && <span class="p-2 text-xs text-secondary">Nothing matches the filter</span>}
			</div>
		</div>
	</div>;
}
