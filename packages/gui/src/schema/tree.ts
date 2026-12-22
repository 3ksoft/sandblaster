import { scope } from "@schema-pop/schema";
import { $geometry } from "./geometry.js";
import { $style } from "./style.js";

type NodeLinks = { id: number; style: number; children?: readonly number[]; popup?: number };

// What a tree must be when its references are broken, or null when it is sound.
function brokenTree(root: number, nodes: readonly NodeLinks[], styleCount: number): string | null {
	const byId = new Map<number, NodeLinks>();
	for (const node of nodes) {
		if (byId.has(node.id)) return "a tree with unique node IDs";
		if (node.style >= styleCount) return "a tree with valid style indices";
		byId.set(node.id, node);
	}
	const pending = [root];
	while (pending.length) {
		const id = pending.pop()!;
		const node = byId.get(id);
		if (!node) return "a tree with each referenced node present exactly once";
		byId.delete(id);
		for (const child of node.children ?? []) pending.push(child);
		if (node.popup !== undefined) pending.push(node.popup);
	}
	return byId.size === 0 ? null : "a tree with every node reachable from the root";
}

export const $tree = scope({
	...$geometry.import(),
	...$style.import(),

	// IDs remain stable when the node array is reordered.
	NodeId: "Index",

	// Values computed by the application, such as the filled part of a slider.
	// They replace the same fields of the style in every state.
	Placement: {
		"+": "reject",
		"grow?": "number >= 0",
		"width?": "Length",
		"height?": "Length",
		"top?": "number",
		"right?": "number",
		"bottom?": "number",
		"left?": "number",
	},

	// Internal layout inputs. Widget semantics and event handlers stay outside this data.
	// The popup is the root of a tree laid out next to this node and above everything else.
	"#Node": { id: "NodeId", style: "Index", "place?": "Placement", "popup?": "NodeId" },
	BoxNode: { "...": "Node", "+": "reject", kind: "'box'", children: "NodeId[]" },
	TextNode: { "...": "Node", "+": "reject", kind: "'text'", text: "string" },
	// One line of editable text. It scrolls sideways instead of wrapping, and its natural width
	// is zero, so typing never moves the layout.
	FieldNode: { "...": "Node", "+": "reject", kind: "'field'", text: "string", placeholder: "string" },
	ImageNode: { "...": "Node", "+": "reject", kind: "'image'", image: "Index" },
	ShaderNode: { "...": "Node", "+": "reject", kind: "'shader'", slot: "Index" },
	LayoutNode: "BoxNode | TextNode | FieldNode | ImageNode | ShaderNode",

	// References are validated once at the data boundary, before layout follows child IDs.
	LayoutTree: [{
		"+": "reject",
		root: "NodeId",
		nodes: "LayoutNode[]",
		styles: "StyleTable",
	}, ":", ({ root, nodes, styles }, ctx) => {
		const expected = brokenTree(root, nodes, styles.length);
		return expected === null || ctx.mustBe(expected);
	}],

	// Persist the style table only once, alongside the node data that refers to it.
	CompiledLayout: [{
		"+": "reject",
		root: "NodeId",
		nodes: "LayoutNode[]",
		compiled: "CompiledStyles",
	}, ":", ({ root, nodes, compiled }, ctx) => {
		const expected = brokenTree(root, nodes, compiled.styles.length);
		return expected === null || ctx.mustBe(expected);
	}],

	// The text of a field during editing. The selection reaches from the anchor to the caret,
	// in UTF-16 offsets. The composed part is not finished in the input method and gets underlined.
	FieldEdit: {
		"+": "reject", id: "NodeId", text: "string", anchor: "Index", caret: "Index", "composed?": "Span",
	},
	"#Span": { "+": "reject", start: "Index", end: "Index" },

	// States and scroll offsets are keyed by node ID.
	LayoutOptions: {
		"+": "reject",
		"theme?": "Index",
		"states?": "Record<string, StyleState>",
		"scroll?": "Record<string, Point>",
		"edit?": "FieldEdit",
	},

	// Both paint and hit testing use the same screen-space clips and box. The clip
	// from the ancestors applies to the box itself, contentClip to what is inside.
	LayoutBox: {
		"+": "reject",
		id: "NodeId",
		rect: "Rect",
		clip: "Clip",
		contentClip: "Clip",
		contentSize: "Size",
		scroll: "Point",
	},
});

export const {
	NodeId, Placement, BoxNode, TextNode, FieldNode, ImageNode, ShaderNode, LayoutNode, LayoutTree,
	CompiledLayout, FieldEdit, LayoutOptions, LayoutBox,
} = $tree.export();

export type NodeId = typeof NodeId.infer;
export type Placement = typeof Placement.infer;
export type BoxNode = typeof BoxNode.infer;
export type TextNode = typeof TextNode.infer;
export type FieldNode = typeof FieldNode.infer;
export type ImageNode = typeof ImageNode.infer;
export type ShaderNode = typeof ShaderNode.infer;
export type LayoutNode = typeof LayoutNode.infer;
export type LayoutTree = typeof LayoutTree.infer;
export type CompiledLayout = typeof CompiledLayout.infer;
export type FieldEdit = typeof FieldEdit.infer;
export type LayoutOptions = typeof LayoutOptions.infer;
export type LayoutBox = typeof LayoutBox.infer;
