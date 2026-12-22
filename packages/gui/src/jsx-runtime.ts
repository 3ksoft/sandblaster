import type { Placement } from "./schema/tree.js";
import type { KeyInput, Nav } from "./view/input.js";

/** Position of the pointer in the content area of the element, and the size of that area. */
export interface DragPoint { x: number; y: number; width: number; height: number }

export type Child = Element | string | number | boolean | null | undefined | Child[];

export interface Props {
	/** String literals only: the build collects and compiles them. */
	class?: string | undefined;
	/** Sizes and offsets known only at run time. They override those from the class. */
	style?: Placement | undefined;
	disabled?: boolean | undefined;
	/** The pointer was pressed and released on this element. */
	onPress?: (() => void) | undefined;
	/** Called on press, on each move until release, also outside the element, and on release. */
	onDrag?: ((at: DragPoint) => void) | undefined;
	/** Gets navigation events of the focused element and its descendants. Return true to stop there. */
	onNav?: ((nav: Nav, player: number) => boolean) | undefined;
	/**
	 * Makes the element hold the keyboard while it has focus, like a text field. Return true for
	 * the keys it used. The others still navigate.
	 */
	onKey?: ((key: KeyInput) => boolean) | undefined;
	/** Takes focus when the element is added to the view. */
	autofocus?: boolean | undefined;
	/**
	 * Makes the element a text field with this text. The engine keeps the text, the caret and the
	 * selection during editing. The field needs a width of its own, such as `w-16` or `grow`.
	 */
	value?: string | undefined;
	/** Shown while the field is empty. */
	placeholder?: string | undefined;
	/** Called after each edit. The application must store the text, as `value` replaces it. */
	onChange?: ((text: string) => void) | undefined;
	/** Called with an edited text on Enter and when focus leaves. Then the field shows `value`. */
	onCommit?: ((text: string) => void) | undefined;
	/**
	 * A press opens these elements next to this one and above everything else, like the list of a
	 * select. They take all input until a press on something with `onPress` in them, a press
	 * outside or Escape closes them. A popup cannot open another one.
	 */
	popup?: (() => Element) | undefined;
	/**
	 * A hint that shows next to this element after the pointer or focus has rested on it for half
	 * a second. It takes no input. The host must call `Ui.tick`.
	 */
	tooltip?: (() => Element) | undefined;
	children?: Child;
}

export interface Element { tag: string; key: string | null; props: Props }

export function jsx<P>(tag: string | ((props: P) => Element), props: P, key?: string | number): Element {
	const element = typeof tag === "string" ? { tag, key: null, props: props as Props } : tag(props);
	return key === undefined ? element : { tag: element.tag, key: String(key), props: element.props };
}
export const jsxs = jsx;

interface TagProps extends Props { key?: string | number }
interface InputProps extends TagProps { value: string }

export declare namespace JSX {
	type Element = import("./jsx-runtime.js").Element;
	interface ElementChildrenAttribute { children: unknown }
	interface IntrinsicAttributes { key?: string | number }
	interface IntrinsicElements { div: TagProps; span: TagProps; button: TagProps; input: InputProps }
}
