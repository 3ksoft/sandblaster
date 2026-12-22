import type { LayoutBox, Rect } from "../schema/index.js";

export type Direction = "up" | "down" | "left" | "right";

// A box as seen along the direction of movement: start and end grow that way,
// left and right are its sides.
function along({ x, y, width, height }: Rect, direction: Direction) {
	switch (direction) {
		case "right": return { start: x, end: x + width, left: y, right: y + height };
		case "left": return { start: -x - width, end: -x, left: y, right: y + height };
		case "down": return { start: y, end: y + height, left: x, right: x + width };
		case "up": return { start: -y - height, end: -y, left: x, right: x + width };
	}
}

/**
 * The box to move to from a rect: the closest one ahead, where a sideways gap counts double.
 * Up and down continue from the other end when nothing is left, as in a menu.
 */
export function nearest(from: Rect, boxes: readonly LayoutBox[], direction: Direction): number | null {
	const origin = along(from, direction);
	const targets = boxes.map(({ id, rect }) => ({ id, ...along(rect, direction) }));

	function find(start: number, end: number) {
		let best: number | null = null, least = Infinity;
		for (const target of targets) {
			if (target.start + target.end <= start + end || target.end <= end) continue;
			// A box that is not entirely ahead counts only in the same row or column. Otherwise
			// a wide one below would be to the right of a narrow one. Touching is not sharing.
			const shared = Math.min(target.right, origin.right) - Math.max(target.left, origin.left);
			if (target.start < end - 0.5 && shared < 0.5) continue;
			const ahead = Math.max(0, target.start - end);
			const aside = Math.max(0, -shared);
			// Among equally close ones take the most centered.
			const shift = Math.abs(target.left + target.right - origin.left - origin.right) / 2;
			const cost = ahead + 2 * aside + shift / 1000;
			if (cost < least) {
				least = cost;
				best = target.id;
			}
		}
		return best;
	}

	const found = find(origin.start, origin.end);
	if (found !== null || direction === "left" || direction === "right") return found;
	const first = Math.min(...targets.map(target => target.start));
	return find(first - 1, first);
}
