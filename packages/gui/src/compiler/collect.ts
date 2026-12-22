import { parseSync, Visitor, type ESTree } from "rolldown/utils";

// Class strings in a TSX module. The value of `class` is a string literal, a condition between
// such values or a constant of the same module. Anything else would be missing from the style
// sheet, so it is an error here and not first on screen.
export function collectClasses(source: string, file: string): string[] {
	const { program, errors } = parseSync(file, source);
	if (errors.length) throw new Error(`${file}: ${errors[0]!.message}`);

	const constants = new Map<string, ESTree.Expression>();
	for (const statement of program.body) {
		const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
		if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") continue;
		for (const { id, init } of declaration.declarations)
			if (id.type === "Identifier" && init) constants.set(id.name, init);
	}

	const classes: string[] = [];
	function add(value: ESTree.JSXAttributeValue | ESTree.JSXExpression | null) {
		switch (value?.type) {
			case "Literal":
				if (typeof value.value !== "string") break;
				classes.push(value.value);
				return;
			case "JSXExpressionContainer":
			case "ParenthesizedExpression":
				return add(value.expression);
			case "ConditionalExpression":
				add(value.consequent);
				return add(value.alternate);
			case "Identifier": {
				if (value.name === "undefined") return;
				const constant = constants.get(value.name);
				if (!constant) break;
				return add(constant);
			}
		}
		throw new Error(`"class" must be a string literal, a condition or a constant of this module`);
	}
	new Visitor({
		JSXAttribute({ name, value, start }) {
			if (name.type !== "JSXIdentifier" || name.name !== "class") return;
			try {
				add(value);
			} catch (error) {
				const line = source.slice(0, start).split("\n").length;
				throw new Error(`${file}:${line}: ${error instanceof Error ? error.message : error}`);
			}
		},
	}).visit(program);
	return classes;
}
