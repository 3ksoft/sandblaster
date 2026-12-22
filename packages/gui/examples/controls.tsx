/** @jsxImportSource #gui */
// Controls of the demos, made of plain elements. The engine provides text editing, popups and
// tooltips. The application holds the values.
import type { Child } from "../src/jsx-runtime.js";

export function format(value: number) { return String(Number(value.toPrecision(5))); }

// The thumb is centered on the end of the filled part, so the track is inset by half of its width.
export function Slider({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
	const change = (to: number) => onChange(Math.round(10 * Math.min(max, Math.max(0, to))) / 10);
	return <div class="grow h-8 px-2 rounded-md focus:ring-2 ring-primary" onDrag={at => change(max * at.x / at.width)}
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

// Text that is not a number brings the old value back.
export function NumberField({ value, onChange }: { value: number; onChange: (value: number) => void }) {
	return <input value={format(value)}
		class="shrink-0 w-20 h-7 px-2 rounded-md border border-muted bg-track text-sm text-right text-primary hover:border-accent focus:ring-2 ring-primary"
		onCommit={text => {
			const number = Number(text.replace(",", "."));
			if (text.trim() !== "" && Number.isFinite(number)) onChange(number);
		}} />;
}

// Triangles from bars, as the font has none.
function Arrow({ down }: { down: boolean }) {
	return down
		? <div class="shrink-0 w-2 flex-col items-center">
			<div class="w-2 h-px bg-secondary" />
			<div class="w-1.5 h-px bg-secondary" />
			<div class="w-1 h-px bg-secondary" />
			<div class="w-0.5 h-px bg-secondary" />
		</div>
		: <div class="shrink-0 w-2 h-2 items-center justify-center">
			<div class="w-px h-2 bg-secondary" />
			<div class="w-px h-1.5 bg-secondary" />
			<div class="w-px h-1 bg-secondary" />
			<div class="w-px h-0.5 bg-secondary" />
		</div>;
}

// The open list belongs to the engine. The current option takes focus, and with it the list
// scrolls to that option.
export function Select({ value, options, onChange }: { value: string; options: string[]; onChange: (value: string) => void }) {
	return <button popup={() =>
		<div class="flex-col top-1 max-h-48 p-1 rounded-md border border-muted bg-surface overflow-scroll">
			{options.map(option => <button key={option} autofocus={option === value} onPress={() => onChange(option)}
				class="shrink-0 items-center h-7 px-2 rounded text-sm text-primary focus:bg-accent focus:text-white">{option}</button>)}
		</div>}
		class="items-center justify-between gap-2 w-40 h-7 px-2 rounded-md border border-muted bg-track hover:border-accent focus:ring-2 ring-primary">
		<span class="text-sm text-primary whitespace-nowrap overflow-hidden">{value}</span>
		<Arrow down />
	</button>;
}

export function Checkbox({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
	return <button onPress={() => onChange(!value)} class={value
		? "shrink-0 size-5 items-center justify-center rounded border border-accent bg-accent text-sm font-bold text-white focus:ring-2 ring-primary"
		: "shrink-0 size-5 rounded border border-muted bg-track hover:border-accent focus:ring-2 ring-primary"}>
		{value ? "✓" : ""}
	</button>;
}

// Escape clears the text first and then leaves the field, as in a browser.
export function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
	return <input value={value} placeholder="Filter" onChange={onChange}
		class="grow h-8 px-2 rounded-md border border-muted bg-track text-sm text-primary hover:border-accent focus:ring-2 ring-primary"
		onKey={({ code }) => {
			if (code !== "Escape" || value === "") return false;
			onChange("");
			return true;
		}} />;
}

export interface SectionProps { title: string; note: string; open: boolean; onToggle: () => void; children?: Child }

// The application holds what is open, so that it can save it or open everything during a search.
export function Section({ title, note, open, onToggle, children }: SectionProps) {
	return <div class="shrink-0 flex-col">
		<button class="items-center gap-2 h-8 px-2 rounded-md hover:bg-track focus:ring-2 ring-primary" onPress={onToggle}>
			<Arrow down={open} />
			<span class="grow text-sm font-bold text-primary">{title}</span>
			<span class="text-xs text-secondary">{note}</span>
		</button>
		{open && <div class="flex-col pb-2">{children}</div>}
	</div>;
}

export function Hint({ title, text }: { title: string; text: string }) {
	return <div class="flex-col top-1 w-72 p-2 gap-1 rounded-md border border-muted bg-surface">
		<span class="text-xs font-bold text-primary">{title}</span>
		<span class="text-xs text-secondary">{text}</span>
	</div>;
}
