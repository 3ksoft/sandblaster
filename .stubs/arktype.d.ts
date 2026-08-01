declare module "arktype" {
	export interface Type<I = any, $ = any> {
		readonly inferIn: I;
		readonly infer: I;
		readonly expression: string;
		readonly internal: any;
		readonly kind: any;
		configure(meta: Record<string, unknown>): Type<I, $>;
	}
	export interface Scope<$ extends object = object> {
		readonly type: <const D>(def: D) => Type<any, $>;
		readonly define: <const D>(def: D) => D;
		export(...names: string[]): Record<string, any>;
		import(): Record<string, any>;
	}
	export function scope<const D extends object>(def: D): Scope<any>;
}
