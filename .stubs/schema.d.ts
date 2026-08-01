declare module "@schema-pop/schema" {
	import type { Scope } from "arktype";
	export interface PopSchemaSettingsPartial { schemaName?: string; autoPack?: boolean; layout?: string; mode?: string; endian?: "le" | "be"; wordSize?: "32" | "64"; version?: string; autoSort?: boolean; }
	export interface TypePlan { name: string; kind: "struct" | "alias" | "enum" | "union"; size: number; paddedSize: number; fields: any[]; type: any; }
	export interface LayoutPlan extends Required<PopSchemaSettingsPartial> { types: TypePlan[]; }
	export const wgsl: Scope<any>;
}
