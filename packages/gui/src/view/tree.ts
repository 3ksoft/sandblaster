import type { Child, Element } from "../jsx-runtime.js";
import type { CompiledLayout, LayoutNode, StyleSheet } from "../schema/index.js";

export interface ViewNode { node: LayoutNode; element: Element; parent: number | null }
export interface ViewTree { layout: CompiledLayout; nodes: Map<number, ViewNode> }

// Remembers the IDs given to the children of an element, by their place in it.
interface Slot { id: number; children: Map<string, Slot> }

// An element that stays at its place between two builds keeps its ID, and with it the state
// that the engine holds for it. IDs of removed elements are not used again.
export function createTreeBuilder({ classes, compiled }: StyleSheet) {
	const styles = new Map(classes.map((name, i) => [name, compiled.indices[i]!]));
	let root: Slot | undefined;
	let nextId = 0;

	return function build(view: Element, opened: number | null = null, hinted: number | null = null): ViewTree {
		const nodes = new Map<number, ViewNode>();

		function add(element: Element, old: Slot | undefined, parent: number | null): Slot {
			const { class: name = "", style: place, children, value, placeholder = "" } = element.props;
			const style = styles.get(name);
			if (style === undefined) throw new Error(`The class "${name}" was not compiled`);
			const slot: Slot = { id: old?.id ?? nextId++, children: new Map() };
			const ids: number[] = [];
			let text: string | null = null;

			// An empty child still counts, so showing it does not move its siblings.
			function visit(child: Child, at: string) {
				if (child === null || child === undefined || typeof child === "boolean") return;
				if (typeof child === "string" || typeof child === "number") {
					text = (text ?? "") + child;
				} else if (Array.isArray(child)) {
					child.forEach((item, i) => visit(item, `${at}.${i}`));
				} else {
					const key = child.key === null ? at : `${at.slice(0, at.lastIndexOf(".") + 1)}$${child.key}`;
					if (slot.children.has(key)) throw new Error(`Two children of "${name}" have the key "${child.key}"`);
					const added = add(child, old?.children.get(key), slot.id);
					slot.children.set(key, added);
					ids.push(added.id);
				}
			}
			visit(children, "");
			if (text !== null && ids.length) throw new Error(`Put the text "${text}" in an element of its own`);
			if (value !== undefined && (text !== null || ids.length)) throw new Error(`The field "${value}" cannot have children`);

			// The popup has no parent, so that nothing in it reaches the elements around the opener.
			const { popup, tooltip, disabled } = element.props;
			const kind = slot.id === opened && !disabled ? "popup" : "tooltip";
			const content = kind === "popup" ? popup : slot.id === hinted ? tooltip : undefined;
			const above = content && add(content(), old?.children.get(kind), null);
			if (above) slot.children.set(kind, above);

			const base = { id: slot.id, style, ...(place && { place }), ...(above && { popup: above.id }) };
			const node: LayoutNode = value !== undefined
				? { ...base, kind: "field", text: value, placeholder }
				: text === null
					? { ...base, kind: "box", children: ids }
					: { ...base, kind: "text", text };
			nodes.set(slot.id, { node, element, parent });
			return slot;
		}

		root = add(view, root, null);
		return { layout: { root: root.id, compiled, nodes: Array.from(nodes.values(), n => n.node) }, nodes };
	};
}
