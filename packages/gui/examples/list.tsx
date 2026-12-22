/** @jsxImportSource #gui */
// Clipping and stacking: a scrolled list with rounded corners, a popup over it
// and over a later sibling. list.html is the same screen in plain CSS.
const rows = Array.from({ length: 12 }, (_, i) => i);

export function List() {
	return <div class="items-start gap-6 p-6">
		<div key="list" class="flex-col gap-1 p-2 w-64 h-48 border-4 border-indigo-400 rounded-3xl bg-zinc-900 overflow-scroll">
			{rows.map(i => <div class={i % 2
				? "shrink-0 h-8 px-3 items-center text-sm rounded bg-zinc-800 text-zinc-300"
				: "shrink-0 h-8 px-3 items-center text-sm rounded bg-indigo-900 text-white"}>Row {i + 1} gęślą jaźń</div>)}
		</div>
		<div class="w-56 h-48 p-4 rounded-xl bg-zinc-800 text-zinc-300 text-base text-center overflow-hidden">
			This long centered paragraph is cut off at the bottom of its box, in the middle of a line of text, exactly where the padding box ends and nothing below may show through.
		</div>
		<div class="absolute left-10 top-44 w-72 h-10 items-center justify-center rounded-full bg-amber-400 text-black text-sm font-bold">
			Popup over both
		</div>
	</div>;
}
