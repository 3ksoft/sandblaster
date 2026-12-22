import type { Overrides, PanelState, Range, Setting, Value } from "../schema/tuning.js";
import { readComments } from "./comments.js";
import { defaultRange, formatValue, snap, widen } from "./numbers.js";
import { copy, getValue, listPaths, type Path, type PathOf, same, setValue, type Tree } from "./paths.js";
import { browserStorage, overridesKey, read, type TuningStorage, write } from "./storage.js";

/** How changes reach the game. It reads values without a kind all the time. */
export interface TuningKind {
	/** A mark next to the name of the value, with an explanation. */
	badge?: string;
	hint?: string;
	/** Applies the changes. Without it they wait until the game calls `applied()`. */
	run?: () => void;
	/** How long to wait for further changes before `run`, in ms. Dragging a slider makes many. */
	delay?: number;
}

export interface TuningAction<Kind extends string = string> {
	label: string;
	hint: string;
	run: () => void;
	/** Highlights the button while changes of this kind wait. */
	kind?: Kind;
}

export interface ListedSetting<P extends string, Kind extends string> {
	path: P;
	section: string;
	label: string;
	comment?: string;
	range?: Range;
	kind?: Kind;
}

export interface TuningOptions<T extends object, Kind extends string> {
	/** The same as for `restoreTuning`. */
	name: string;
	/** The object that the game reads. The panel writes into it. */
	values: T;
	/** The values from the code, which `restoreTuning` returned. */
	initial: NoInfer<T>;
	/** Source of the file with the object. Comments above its keys become hints. */
	source?: string;
	kinds?: Record<Kind, TuningKind>;
	/** The kinds of values. */
	apply?: { readonly [P in Path<T>]?: NoInfer<Kind> };
	/** Minimum, maximum and step. By default a slider goes from 0 to about three times the value. */
	ranges?: { readonly [P in PathOf<T, number>]?: Range };
	/** What a text can be. */
	options?: { readonly [P in PathOf<T, string>]?: readonly string[] };
	/** Shows only these values, with labels and sections of their own. */
	settings?: readonly ListedSetting<Path<T>, NoInfer<Kind>>[];
	actions?: readonly TuningAction<NoInfer<Kind>>[];
	/** What is open on the first visit. */
	state?: Partial<PanelState>;
	storage?: TuningStorage | null;
}

/** The tuning of some game, for a view. */
export type AnyTuning = Tuning<object, string>;

export interface TuningSection { name: string; comment: string; settings: Setting[] }

type Table<V> = Readonly<Record<string, V | undefined>>;

/** Sections are the first keys of paths. Values outside of any go first. */
function listSettings(initial: Tree): ListedSetting<string, string>[] {
	const listed = listPaths(initial).map(path => {
		const dot = path.indexOf(".");
		return { path, section: dot < 0 ? "general" : path.slice(0, dot), label: path.slice(dot + 1) };
	});
	return [...listed.filter(({ path, label }) => path === label), ...listed.filter(({ path, label }) => path !== label)];
}

/** What a tuning panel shows and does, without the drawing. */
export class Tuning<T extends object, Kind extends string = never> {
	readonly sections: readonly TuningSection[];
	readonly settings: readonly Setting[];
	readonly kinds: Table<TuningKind>;
	readonly actions: readonly TuningAction<Kind>[];

	private readonly name: string;
	private readonly values: Tree;
	private readonly storage: TuningStorage | null;
	private readonly ranges = new Map<Setting, Range>();
	// The values at the last look, to notice the changes that the game makes itself.
	private readonly seen = new Map<Setting, Value>();
	// The values that the game runs with, for kinds without `run`.
	private readonly inGame = new Map<Setting, Value>();
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly listeners = new Set<() => void>();
	private readonly state: PanelState;
	private query = "";
	// Sections that were closed during this search.
	private readonly closed = new Set<string>();

	constructor({ name, values, initial, source = "", kinds, apply, ranges, options, settings, actions = [], state,
		storage = browserStorage() }: TuningOptions<T, Kind>) {
		this.name = name;
		this.values = values as Tree;
		this.kinds = kinds ?? {};
		this.actions = actions;
		this.storage = storage;
		this.state = { open: false, sections: [], ...state, ...read<PanelState>(storage, this.stateKey) };

		const comments = readComments(source);
		const sections = new Map<string, TuningSection>();
		const listed: readonly ListedSetting<string, string>[] = settings ?? listSettings(initial as Tree);
		this.settings = listed.map(({ path, section, label, comment, range, kind }) => {
			const value = getValue(initial as Tree, path);
			if (value === undefined) throw new Error("There is nothing to tune at " + path);
			const choices = (options as Table<readonly string[]> | undefined)?.[path];
			kind ??= (apply as Table<string> | undefined)?.[path];
			const setting: Setting = {
				path, section, label, comment: comment ?? comments.get(path) ?? "", initial: value,
				...kind !== undefined && { kind },
				...choices && { options: [...choices] },
			};
			if (typeof value === "number")
				this.ranges.set(setting, range ?? (ranges as Table<Range> | undefined)?.[path] ?? defaultRange(value));
			if (!sections.has(section)) sections.set(section, { name: section, comment: comments.get(section) ?? "", settings: [] });
			sections.get(section)!.settings.push(setting);
			this.look(setting);
			return setting;
		});
		this.sections = [...sections.values()];
		for (const kind in this.kinds) this.applied(kind as Kind);
	}

	value(setting: Setting): Value {
		return getValue(this.values, setting.path) ?? setting.initial;
	}

	/** Grows with the value, which can be typed or set by the game, and never shrinks. */
	range(setting: Setting): Range { return this.ranges.get(setting)!; }

	isChanged(setting: Setting) { return !same(this.value(setting), setting.initial); }

	get changed() { return this.settings.filter(setting => this.isChanged(setting)); }

	set(setting: Setting, value: Value) { this.change([[setting, value]]); }

	setItem(setting: Setting, index: number, item: number) {
		this.set(setting, (this.value(setting) as number[]).map((old, k) => k === index ? item : old));
	}

	/** Sets the value to the nearest step of the slider. */
	slide(setting: Setting, position: number) { this.set(setting, snap(this.range(setting), position)); }

	/** Goes back to the values from the code, by default all. */
	reset(settings: readonly Setting[] = this.changed) {
		this.change(settings.map(setting => [setting, setting.initial]));
	}

	/** The changes, for pasting into the code. */
	get text() {
		const { changed } = this;
		return [`// ${this.name} tuning: ${changed.length} changed, with the values from the code after //`,
			...changed.map(setting => `${setting.path}: ${formatValue(this.value(setting))} // ${formatValue(setting.initial)}`),
		].join("\n");
	}

	/** Whether changes of a kind without `run` wait for the game. */
	isWaiting(kind: Kind) {
		return this.settings.some(setting => setting.kind === kind && this.inGame.has(setting) &&
			!same(this.value(setting), this.inGame.get(setting)));
	}

	/** The game calls it when it runs with the current values of this kind, such as after a restart. */
	applied(kind: Kind) {
		if (this.kinds[kind]?.run) return;
		for (const setting of this.settings) if (setting.kind === kind) this.inGame.set(setting, copy(this.value(setting)));
		this.notify();
	}

	/** Shows and saves what the game or the console changed, without applying it. Call it now and then. */
	refresh() {
		const changed = this.settings.filter(setting => !same(this.value(setting), this.seen.get(setting)));
		if (!changed.length) return;
		for (const setting of changed) this.look(setting);
		this.save();
		this.notify();
	}

	get filter() { return this.query; }
	set filter(text: string) {
		this.query = text;
		this.closed.clear();
		this.notify();
	}

	isFound({ section, path, label }: Setting) {
		return `${section} ${path} ${label}`.toLowerCase().includes(this.query.trim().toLowerCase());
	}

	/** A search opens all sections with something found, and leaves alone what was open before. */
	isSectionOpen({ name, settings }: TuningSection) {
		return this.query.trim() ? !this.closed.has(name) && settings.some(setting => this.isFound(setting))
			: this.state.sections.includes(name);
	}

	toggleSection(section: TuningSection) {
		const { name } = section, open = this.isSectionOpen(section);
		if (this.query.trim()) this.closed[open ? "add" : "delete"](name);
		else {
			this.state.sections = open ? this.state.sections.filter(other => other !== name) : [...this.state.sections, name];
			write(this.storage, this.stateKey, this.state);
		}
		this.notify();
	}

	get isOpen() { return this.state.open; }
	set isOpen(open: boolean) {
		this.state.open = open;
		write(this.storage, this.stateKey, this.state);
		this.notify();
	}

	/** Calls the listener after each change, until the returned function is called. */
	subscribe(listener: () => void) {
		this.listeners.add(listener);
		return () => { this.listeners.delete(listener); };
	}

	private get stateKey() { return this.name + ".tuningUi"; }

	private notify() { for (const listener of this.listeners) listener(); }

	private change(changes: readonly (readonly [Setting, Value])[]) {
		const changed = changes.filter(([setting, value]) => !same(this.value(setting), value));
		if (!changed.length) return;
		for (const [setting, value] of changed) {
			setValue(this.values, setting.path, value);
			this.look(setting);
		}
		this.save();
		for (const kind of new Set(changed.map(([{ kind }]) => kind))) {
			const { run, delay = 0 } = this.kinds[kind ?? ""] ?? {};
			if (run) this.later("apply " + kind, delay, run);
		}
		this.notify();
	}

	private look(setting: Setting) {
		const value = this.value(setting);
		this.seen.set(setting, copy(value));
		if (typeof value === "number") this.ranges.set(setting, widen(this.range(setting), value));
	}

	private save() {
		this.later("save", 250, () => {
			const overrides: Overrides = Object.fromEntries(this.changed.map(setting =>
				[setting.path, { value: this.value(setting), base: setting.initial }]));
			write(this.storage, overridesKey(this.name), overrides);
		});
	}

	private later(name: string, delay: number, run: () => void) {
		clearTimeout(this.timers.get(name));
		this.timers.set(name, setTimeout(run, delay));
	}
}
