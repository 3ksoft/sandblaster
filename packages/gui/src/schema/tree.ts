import { type } from "arktype";
import { Clip, Index, Point, Rect, Size } from "./geometry.js";
import { CompiledStyles, StyleState, StyleTable } from "./style.js";

export const NodeId = Index;
export type NodeId = typeof NodeId.infer;

// Internal layout inputs. Widget semantics and event handlers stay outside this data.
const node = { "+": "reject", id: NodeId, style: Index } as const;
export const LayoutNode = type.or(
	{ ...node, kind: "'box'", children: NodeId.array() },
	{ ...node, kind: "'text'", text: "string" },
	{ ...node, kind: "'image'", image: Index },
	{ ...node, kind: "'shader'", slot: Index },
);
export type LayoutNode = typeof LayoutNode.infer;

// IDs remain stable when the array is reordered. Validate references once at
// the data boundary, before layout follows child IDs.
export const LayoutTree = type({
	"+": "reject",
	root: NodeId,
	nodes: LayoutNode.array(),
	styles: StyleTable,
}).narrow((tree, ctx) => {
	const byId = new Map<NodeId, LayoutNode>();
	for (const node of tree.nodes) {
		if (byId.has(node.id)) return ctx.mustBe("a tree with unique node IDs");
		if (node.style >= tree.styles.length) return ctx.mustBe("a tree with valid style indices");
		byId.set(node.id, node);
	}
	const pending = [tree.root];
	while (pending.length) {
		const id = pending.pop()!;
		const node = byId.get(id);
		if (!node) return ctx.mustBe("a tree with each referenced node present exactly once");
		byId.delete(id);
		if (node.kind === "box") {
			for (const child of node.children) pending.push(child);
		}
	}
	return byId.size === 0 || ctx.mustBe("a tree with every node reachable from the root");
});
export type LayoutTree = typeof LayoutTree.infer;

// Persist the style table only once, alongside the node data that refers to it.
export const CompiledLayout = type({
	"+": "reject",
	root: NodeId,
	nodes: LayoutNode.array(),
	compiled: CompiledStyles,
}).narrow(({ root, nodes, compiled }, ctx) =>
	LayoutTree.allows({ root, nodes, styles: compiled.styles }) || ctx.mustBe("a valid layout tree")
);
export type CompiledLayout = typeof CompiledLayout.infer;

export const LayoutOptions = type({
	"+": "reject",
	"theme?": Index,
	"states?": type({ "[string]": StyleState }),
	"scroll?": type({ "[string]": Point }),
});
export type LayoutOptions = typeof LayoutOptions.infer;

// Both paint and hit testing use the same screen-space clips and box. The clip
// from the ancestors applies to the box itself, contentClip to what is inside.
export const LayoutBox = type({
	"+": "reject",
	id: NodeId,
	rect: Rect,
	clip: Clip,
	contentClip: Clip,
	contentSize: Size,
	scroll: Point,
});
export type LayoutBox = typeof LayoutBox.infer;
