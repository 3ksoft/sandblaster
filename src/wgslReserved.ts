// Słowa, których WGSL nie przyjmuje jako identyfikatorów: słowa kluczowe i słowa zarezerwowane ze
// specyfikacji (W3C WGSL, „Keyword Summary” i „Reserved Words”). Kompilator shadera odrzuca je
// dopiero na urządzeniu, a linker może powiedzieć wcześniej, które pole schemy albo który zasób
// trzeba przemianować.

export const WGSL_KEYWORDS: ReadonlySet<string> = new Set([
	"alias", "break", "case", "const", "const_assert", "continue", "continuing", "default",
	"diagnostic", "discard", "else", "enable", "false", "fn", "for", "if", "let", "loop",
	"override", "requires", "return", "struct", "switch", "true", "var", "while",
]);

export const WGSL_RESERVED_WORDS: ReadonlySet<string> = new Set([
	"NULL", "Self", "abstract", "active", "alignas", "alignof", "as", "asm", "asm_fragment",
	"async", "attribute", "auto", "await", "become", "cast", "catch", "class", "co_await",
	"co_return", "co_yield", "coherent", "column_major", "common", "compile", "compile_fragment",
	"concept", "const_cast", "consteval", "constexpr", "constinit", "crate", "debugger",
	"decltype", "delete", "demote", "demote_to_helper", "do", "dynamic_cast", "enum", "explicit",
	"export", "extends", "extern", "external", "fallthrough", "filter", "final", "finally",
	"friend", "from", "fxgroup", "get", "goto", "groupshared", "highp", "impl", "implements",
	"import", "inline", "instanceof", "interface", "layout", "lowp", "macro", "macro_rules",
	"match", "mediump", "meta", "mod", "module", "move", "mut", "mutable", "namespace", "new",
	"nil", "noexcept", "noinline", "nointerpolation", "non_coherent", "noncoherent",
	"noperspective", "null", "nullptr", "of", "operator", "package", "packoffset", "partition",
	"pass", "patch", "pixelfragment", "precise", "precision", "premerge", "priv", "protected",
	"pub", "public", "readonly", "ref", "regardless", "register", "reinterpret_cast", "require",
	"resource", "restrict", "self", "set", "shared", "sizeof", "smooth", "snorm", "static",
	"static_assert", "static_cast", "std", "subroutine", "super", "target", "template", "this",
	"thread_local", "throw", "trait", "try", "type", "typedef", "typeid", "typename", "typeof",
	"union", "unless", "unorm", "unsafe", "unsized", "use", "using", "varying", "virtual",
	"volatile", "wgsl", "where", "with", "writeonly", "yield",
]);

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Dlaczego `name` nie może być identyfikatorem WGSL, albo null, gdy może. */
export function wgslIdentifierProblem(name: string): string | null {
	if (!IDENTIFIER.test(name)) return "is not a valid WGSL identifier";
	if (name === "_") return "is the WGSL placeholder '_', not an identifier";
	if (name.startsWith("__")) return "starts with '__', which WGSL reserves";
	if (WGSL_KEYWORDS.has(name)) return "is a WGSL keyword";
	if (WGSL_RESERVED_WORDS.has(name)) return "is a reserved word in WGSL";
	return null;
}
