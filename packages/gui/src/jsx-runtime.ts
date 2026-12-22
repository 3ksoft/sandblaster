import type { Placement } from "./schema/tree.js";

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
	children?: Child;
}

export interface Element { tag: string; key: string | null; props: Props }

export function jsx<P>(tag: string | ((props: P) => Element), props: P, key?: string | number): Element {
	const element = typeof tag === "string" ? { tag, key: null, props: props as Props } : tag(props);
	return key === undefined ? element : { tag: element.tag, key: String(key), props: element.props };
}
export const jsxs = jsx;

interface TagProps extends Props { key?: string | number }

export declare namespace JSX {
	type Element = import("./jsx-runtime.js").Element;
	interface ElementChildrenAttribute { children: unknown }
	interface IntrinsicAttributes { key?: string | number }
	interface IntrinsicElements { div: TagProps; span: TagProps; button: TagProps }
}
