declare module "@schema-pop/exporter" {
	import type { LayoutPlan } from "@schema-pop/schema";
	export function exportPlan(plan: LayoutPlan, target: "wgsl"): string;
}
