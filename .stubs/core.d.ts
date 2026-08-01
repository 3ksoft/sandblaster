declare module "@schema-pop/core" {
	import type { LayoutPlan, PopSchemaSettingsPartial } from "@schema-pop/schema";
	export interface RuntimeCodecSuite { get(name: string): { serialize(value: unknown, view: DataView, offset?: number): void; deserialize(view: DataView, offset?: number): unknown; }; }
	export function createRuntimeCodec(plan: LayoutPlan): RuntimeCodecSuite;
	export class SchemaAnalyzer { analyze(input: unknown, settings?: PopSchemaSettingsPartial): { plan: LayoutPlan }; }
}
