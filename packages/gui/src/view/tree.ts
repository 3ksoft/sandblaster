import type { Child, Element } from "../jsx-runtime.js";
import type { NodeLookup } from "../layout/index.js";
import type { CompiledLayout, LayoutNode, StyleSheet } from "../schema/index.js";

export interface ViewNode { node: LayoutNode; element: Element; parent: number | null }
export interface ViewTree {
	layout: CompiledLayout;
	nodes: Map<number, ViewNode>;
}

export interface UiTree {
	layout: CompiledLayout;
	byId: NodeLookup;
	disabled: number[];
	autofocus: number[];
	has(id: number): boolean;
	node(id: number): LayoutNode | undefined;
	element(id: number): Element | undefined;
	parent(id: number): number | null;
}

// Remembers the IDs given to the children of an element, by their place in it.
// Positional children live in arrays; small keyed lists stay in parallel arrays and promote to a Map.
interface SlotGroup {
	slots: (Slot | undefined)[] | undefined;
	groups: (SlotGroup | undefined)[] | undefined;
	keyNames: string[] | undefined;
	keySlots: Slot[] | undefined;
	keyed: Map<string, Slot> | undefined;
}

interface Slot {
	id: number;
	single: Slot | undefined;
	singleKey: string | undefined;
	singleKeyed: Slot | undefined;
	group: SlotGroup | undefined;
	popup: Slot | undefined;
	tooltip: Slot | undefined;
}

const EMPTY_IDS: number[] = [];

export function createUiTreeBuilder({ classes, compiled }: StyleSheet) {
	const styles = new Map<string, number>();
	for (let i = 0; i < classes.length; i++) styles.set(classes[i]!, compiled.indices[i]!);
	let root: Slot | undefined;
	let nextId = 0;

	return function build(view: Element, opened: number | null = null, hinted: number | null = null): UiTree {
		const layoutNodes: LayoutNode[] = [];
		const disabled: number[] = [];
		const autofocus: number[] = [];
		const cap = nextId < 65536 ? nextId : 0;
		let denseNodes: (LayoutNode | undefined)[] | null = nextId < 65536 ? new Array<LayoutNode | undefined>(cap) : null;
		let denseElements: (Element | undefined)[] | null = nextId < 65536 ? new Array<Element | undefined>(cap) : null;
		let denseParents: number[] | null = nextId < 65536 ? new Array<number>(cap) : null;
		let sparseNodes: Map<number, LayoutNode> | null = denseNodes ? null : new Map();
		let sparseElements: Map<number, Element> | null = denseNodes ? null : new Map();
		let sparseParents: Map<number, number> | null = denseNodes ? null : new Map();

		function spillToSparse() {
			sparseNodes = new Map();
			sparseElements = new Map();
			sparseParents = new Map();
			const dn = denseNodes!;
			const de = denseElements!;
			const dp = denseParents!;
			for (let i = 0; i < dn.length; i++) {
				const n = dn[i];
				if (n !== undefined) {
					sparseNodes.set(i, n);
					sparseElements.set(i, de[i]!);
					sparseParents.set(i, dp[i]!);
				}
			}
			denseNodes = null;
			denseElements = null;
			denseParents = null;
		}

		// Accumulators for the active array-children traversal (saved/restored across nested add()).
		let accIds: number[] | null = null;
		let accText: string | null = null;

		function visitArray(
			arr: readonly Child[],
			oldGroup: SlotGroup | undefined,
			parentId: number,
			parentName: string,
		): SlotGroup {
			const oldSlots = oldGroup ? oldGroup.slots : undefined;
			const oldGroups = oldGroup ? oldGroup.groups : undefined;
			const oldKeyNames = oldGroup ? oldGroup.keyNames : undefined;
			const oldKeySlots = oldGroup ? oldGroup.keySlots : undefined;
			const oldKeyed = oldGroup ? oldGroup.keyed : undefined;

			let slots: (Slot | undefined)[] | undefined;
			let groups: (SlotGroup | undefined)[] | undefined;
			let keyNames: string[] | undefined;
			let keySlots: Slot[] | undefined;
			let keyed: Map<string, Slot> | undefined;
			let keyIndex = 0;

			for (let i = 0; i < arr.length; i++) {
				const item = arr[i];
				if (item === null || item === undefined || typeof item === "boolean") continue;
				if (typeof item === "string" || typeof item === "number") {
					accText = accText === null ? String(item) : accText + item;
				} else if (Array.isArray(item)) {
					const sub = visitArray(item, oldGroups ? oldGroups[i] : undefined, parentId, parentName);
					if (!groups) groups = [];
					groups[i] = sub;
				} else {
					const childKey = item.key;
					let added: Slot;
					if (childKey === null) {
						const prevIds = accIds, prevText = accText;
						added = add(item, oldSlots ? oldSlots[i] : undefined, parentId);
						accIds = prevIds; accText = prevText;
						if (!slots) slots = [];
						slots[i] = added;
					} else {
						let prev: Slot | undefined;
						if (oldKeyed !== undefined) {
							prev = oldKeyed.get(childKey);
						} else if (oldKeyNames !== undefined) {
							if (keyIndex < oldKeyNames.length && oldKeyNames[keyIndex] === childKey) {
								prev = oldKeySlots![keyIndex];
							} else {
								for (let k = 0; k < oldKeyNames.length; k++) {
									if (oldKeyNames[k] === childKey) { prev = oldKeySlots![k]; break; }
								}
							}
						}
						keyIndex++;

						if (keyed !== undefined) {
							if (keyed.has(childKey)) throw new Error(`Two children of "${parentName}" have the key "${childKey}"`);
							const prevIds = accIds, prevText = accText;
							added = add(item, prev, parentId);
							accIds = prevIds; accText = prevText;
							keyed.set(childKey, added);
						} else if (keyNames === undefined) {
							const prevIds = accIds, prevText = accText;
							added = add(item, prev, parentId);
							accIds = prevIds; accText = prevText;
							keyNames = [childKey];
							keySlots = [added];
						} else {
							for (let k = 0; k < keyNames.length; k++) {
								if (keyNames[k] === childKey) throw new Error(`Two children of "${parentName}" have the key "${childKey}"`);
							}
							const prevIds = accIds, prevText = accText;
							added = add(item, prev, parentId);
							accIds = prevIds; accText = prevText;
							if (keyNames.length < 8) {
								keyNames.push(childKey);
								keySlots!.push(added);
							} else {
								keyed = new Map<string, Slot>();
								for (let k = 0; k < keyNames.length; k++) keyed.set(keyNames[k]!, keySlots![k]!);
								keyed.set(childKey, added);
								keyNames = undefined;
								keySlots = undefined;
							}
						}
					}
					if (!accIds) accIds = [];
					accIds.push(added.id);
				}
			}

			if (oldGroup !== undefined) {
				oldGroup.slots = slots;
				oldGroup.groups = groups;
				oldGroup.keyNames = keyNames;
				oldGroup.keySlots = keySlots;
				oldGroup.keyed = keyed;
				return oldGroup;
			}
			return { slots, groups, keyNames, keySlots, keyed };
		}

		function add(element: Element, old: Slot | undefined, parent: number | null): Slot {
			const props = element.props;
			const name = props.class ?? "";
			const style = styles.get(name);
			if (style === undefined) throw new Error(`The class "${name}" was not compiled`);

			// Save old child links before reusing the Slot object in place.
			let id: number;
			let slot: Slot;
			let oldSingle: Slot | undefined;
			let oldSingleKey: string | undefined;
			let oldSingleKeyed: Slot | undefined;
			let oldGroup: SlotGroup | undefined;
			let oldPopup: Slot | undefined;
			let oldTooltip: Slot | undefined;
			if (old !== undefined) {
				id = old.id;
				oldSingle = old.single;
				oldSingleKey = old.singleKey;
				oldSingleKeyed = old.singleKeyed;
				oldGroup = old.group;
				oldPopup = old.popup;
				oldTooltip = old.tooltip;
				old.single = undefined;
				old.singleKey = undefined;
				old.singleKeyed = undefined;
				old.group = undefined;
				old.popup = undefined;
				old.tooltip = undefined;
				slot = old;
			} else {
				id = nextId++;
				slot = {
					id, single: undefined, singleKey: undefined, singleKeyed: undefined,
					group: undefined, popup: undefined, tooltip: undefined,
				};
			}

			if (props.disabled === true) disabled.push(id);
			if (props.autofocus) autofocus.push(id);

			const children = props.children;
			let ids: number[] | null = null;
			let text: string | null = null;

			if (children !== null && children !== undefined && typeof children !== "boolean") {
				if (typeof children === "string") {
					text = children;
				} else if (typeof children === "number") {
					text = String(children);
				} else if (Array.isArray(children)) {
					accIds = null;
					accText = null;
					slot.group = visitArray(children, oldGroup, id, name);
					ids = accIds;
					text = accText;
				} else {
					const childKey = children.key;
					let added: Slot;
					if (childKey === null) {
						added = add(children, oldSingle, id);
						slot.single = added;
					} else {
						const prev = oldSingleKey === childKey ? oldSingleKeyed : undefined;
						added = add(children, prev, id);
						slot.singleKey = childKey;
						slot.singleKeyed = added;
					}
					ids = [added.id];
				}
			}

			const value = props.value;
			if (text !== null && ids !== null) throw new Error(`Put the text "${text}" in an element of its own`);
			if (value !== undefined && (text !== null || ids !== null)) throw new Error(`The field "${value}" cannot have children`);

			// The popup has no parent, so that nothing in it reaches the elements around the opener.
			let above: Slot | undefined;
			if (id === opened && !props.disabled && props.popup) {
				above = add(props.popup(), oldPopup, null);
				slot.popup = above;
			} else if (id === hinted && props.tooltip && !(id === opened && !props.disabled)) {
				above = add(props.tooltip(), oldTooltip, null);
				slot.tooltip = above;
			}

			const place = props.style;
			let node: LayoutNode;
			if (value !== undefined) {
				const placeholder = props.placeholder ?? "";
				node = place
					? (above ? { id, style, place, popup: above.id, kind: "field", text: value, placeholder }
						: { id, style, place, kind: "field", text: value, placeholder })
					: (above ? { id, style, popup: above.id, kind: "field", text: value, placeholder }
						: { id, style, kind: "field", text: value, placeholder });
			} else if (text === null) {
				const childIds = ids ?? EMPTY_IDS;
				node = place
					? (above ? { id, style, place, popup: above.id, kind: "box", children: childIds }
						: { id, style, place, kind: "box", children: childIds })
					: (above ? { id, style, popup: above.id, kind: "box", children: childIds }
						: { id, style, kind: "box", children: childIds });
			} else {
				node = place
					? (above ? { id, style, place, popup: above.id, kind: "text", text }
						: { id, style, place, kind: "text", text })
					: (above ? { id, style, popup: above.id, kind: "text", text }
						: { id, style, kind: "text", text });
			}

			layoutNodes.push(node);
			const parentId = parent === null ? -1 : parent;
			if (denseNodes !== null) {
				if (id < 65536) {
					denseNodes[id] = node;
					denseElements![id] = element;
					denseParents![id] = parentId;
				} else {
					spillToSparse();
					sparseNodes!.set(id, node);
					sparseElements!.set(id, element);
					sparseParents!.set(id, parentId);
				}
			} else {
				sparseNodes!.set(id, node);
				sparseElements!.set(id, element);
				sparseParents!.set(id, parentId);
			}
			return slot;
		}

		root = add(view, root, null);
		const dn = denseNodes;
		if (dn !== null) {
			const de = denseElements!;
			const dp = denseParents!;
			const byId: NodeLookup = { get: (id: number) => dn[id] };
			return {
				layout: { root: root.id, compiled, nodes: layoutNodes },
				byId,
				disabled,
				autofocus,
				has: (id: number) => dn[id] !== undefined,
				node: (id: number) => dn[id],
				element: (id: number) => de[id],
				parent: (id: number) => {
					const p = dp[id];
					return p === undefined || p < 0 ? null : p;
				},
			};
		}
		const sn = sparseNodes!;
		const se = sparseElements!;
		const sp = sparseParents!;
		return {
			layout: { root: root.id, compiled, nodes: layoutNodes },
			byId: sn,
			disabled,
			autofocus,
			has: (id: number) => sn.has(id),
			node: (id: number) => sn.get(id),
			element: (id: number) => se.get(id),
			parent: (id: number) => {
				const p = sp.get(id);
				return p === undefined || p < 0 ? null : p;
			},
		};
	};
}

// An element that stays at its place between two builds keeps its ID, and with it the state
// that the engine holds for it. IDs of removed elements are not used again.
export function createTreeBuilder(sheet: StyleSheet) {
	const buildUi = createUiTreeBuilder(sheet);
	return function build(view: Element, opened: number | null = null, hinted: number | null = null): ViewTree {
		const tree = buildUi(view, opened, hinted);
		const nodes = new Map<number, ViewNode>();
		const list = tree.layout.nodes;
		for (let i = 0; i < list.length; i++) {
			const node = list[i]!;
			nodes.set(node.id, { node, element: tree.element(node.id)!, parent: tree.parent(node.id) });
		}
		return { layout: tree.layout, nodes };
	};
}
