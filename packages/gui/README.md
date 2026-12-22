# @sandblaster/gui

ArkType data contracts, a build-time style compiler, CPU flex layout and a native SDL3 panel experiment.
See the [GUI plan](../../docs/gui/plan.md) for stages and decisions.

```sh
cd packages/gui
bun run check
bun run build
```

## SDL3 demo

On Linux x86-64 with a Vulkan driver and a running Wayland or X11 session, run
these commands from the repository root on NixOS. The first build fetches the
pinned Dawn archive and SDL3 headers and libraries.

```sh
bun install --cwd packages/vector --frozen-lockfile
nix shell nixpkgs#clang -c bun run --cwd packages/gui demo
```

Drag Gravity to edit the draft. Apply copies it to the displayed applied value.
Reset restores the draft to 9.8. Click Light or Dark or press T to switch
themes. Escape closes the window. No game or physics engine is attached.

Use `smoke` in place of `demo` to present two frames, resize, switch themes
and save `dist/panel-0.png` and `dist/panel-1.png` under this package.
This needs a surface supporting CopySrc and SDL 3.4+ for PNG output.
After a build, rerun with `bun examples/window.ts` from this directory.
Set `SDL_VIDEO_DRIVER=x11` to exercise X11 explicitly.

The demo loads `dist/panel.json` and Intel One Mono data from Vector Lab.
It shares flex boxes between painting and hit testing and replays the display list
in one render pass, with the same shaders and instance data as the browser.
Only the slider is drawn by the demo itself, by appending commands. It runs in Bun
with a small Dawn bridge in `packages/native`. A platform host API and a standalone
scriptc build remain open.

## Browser demo

Run `bun run dev` for the same panel in a browser. `/?scene=list` shows a scrolled
list with rounded clipping and an overlapping popup, `/list.html` the same screen
in plain CSS. Mouse wheel scrolls the list.

## Native check

```sh
nix shell nixpkgs#clang nixpkgs#binutils -c bun run native
```

This compiles style resolution, layout, text layout and paint with scriptc and
compares 15 display lists of the panel and the scrolled list with Bun's, byte for
byte. It needs the dependencies of `packages/native`, but no GPU or window. Code
that [native/core.ts](native/core.ts) reaches must not import ArkType or the style
compiler at run time. Compiled layouts are read from our own build output and are
not validated again.

## Layout

```ts
import { computeLayout } from "@sandblaster/gui/layout";

const boxes = computeLayout(panel, { width: 760, height: 500 },
    (text, size, maxWidth, face) => fonts[face]!.measure(text, size, maxWidth),
    { theme: 0, states: { 17: { hover: true } }, scroll: { 5: { x: 0, y: 30 } } });
```

Pass a validated `CompiledLayout` and a font measurement function. Use
`LayoutOptions` for state and scroll requests keyed by node ID. The output
is a flat array in tree paint order. Hidden subtrees are omitted. Each box
contains a screen-space border rect, content extent including padding and borders,
and clamped scroll offset. `clip` comes from the ancestors and applies to the box
itself. `contentClip` applies to its text and children, and with hidden or scroll
overflow it ends at the inner edge of the border. A single rounded clip retains
intact corners and approximates intersections of multiple rounded edges.

The root defaults to the viewport. Rows default to stretch across the cross
axis, shrink 1 and grow 0. Explicit fit sizes use intrinsic measurements.
Widths resolve before measuring wrapped heights. Absolute children use the
parent content area and take no space in flow. Use `shrink-0` for fixed items
in a scrollable list. Scroll input and painting clipped glyphs remain separate
from computing geometry. No wrapping of flex items, margins, grid or baseline alignment.

Run `bun run compare` here to check the panel against independent HTML/CSS
in Chromium via `tools/frames.ts`. It checks the bounds of all nodes within
0.25 logical pixels and compares line starts in a separate wrapping fixture at
400 and 760 px wide, DPR 1 and 2. Painted text lines, including a centered
paragraph, must start within 0.25 px of the browser's and sit within 1 px
vertically, since Chrome rounds font metrics to whole pixels. Captures and
measurements go to `dist/reference-*`. This check does not compare rendered pixels.

## Paint

```ts
import { paint } from "@sandblaster/gui/paint";

const commands = paint(panel, boxes,
    (text, size, maxWidth, face) => fonts[face]!.layout(text, size, maxWidth), options);
```

Pass the same tree and options that produced the boxes. The result is a `DisplayList`
in paint order. Commands outside their clip and fully transparent ones are left out.
A text node acts like a CSS flex container with one anonymous item: `items-*` and
`justify-*` place the block of lines, `text-left`, `text-center` and `text-right`
align lines within it. Without `justify-*` the block spans the full width.

Text color is not inherited and defaults to black, borders to gray-200. Opacity
multiplies down the tree into each command. Overlapping translucent elements show
through one another, where CSS would fade them as one group.

## Render

```ts
import { createGuiRenderer } from "@sandblaster/gui/webgpu";

const gui = await createGuiRenderer(device, { format, fonts: [regular, bold] });
// Inside a pass that already holds the game frame:
gui.render(pass, commands, { width, height, pixelWidth, pixelHeight });
```

The caller owns the pass, so the GUI can go over a game. Each font is `{ info, data }`
with the contents of `font.json` and `font.bin`, in the order of the font indices.
Fonts are joined into one set of buffers: adjacent text shares a draw in any font
and size, and the clip travels with each glyph and rect. Call `render` once per
submission. Image and shader commands go to the `surface` option.

`@sandblaster/gui/render` has the part without a device, for other hosts:
`encode` turns a display list into instance data and draws, `packFonts` joins fonts,
and `rectShader` and `textShader` are complete WGSL modules.

The shaders are written in [shaders/link.ts](shaders/link.ts) and linked by
Sandblaster from the records in `src/schema/gpu.ts`. Run `bun run shaders` after
changing either. The output, `src/render/shaders.generated.ts`, also holds the field
offsets that `encode` writes to, and a test fails when it is stale.

## Styles

```ts
import { compileStyles } from "@sandblaster/gui/compiler";
import { resolveStyle } from "@sandblaster/gui/style";

const table = compileStyles(["px-3 bg-accent hover:bg-blue-600"], [
    { accent: "blue-500" }, { accent: "indigo-600" },
]);
const style = resolveStyle(table, table.indices[0]!, { hover: true }, 1);
```

Pass an explicit list of class strings at build time. Each input maps through
`indices` to a deduplicated entry. A semantic color must exist in every theme
as a palette key or packed 0xRRGGBBAA. Built-in colors take precedence.
The third compiler argument maps regular, bold, italic and boldItalic to face
indices. The style resolver has no runtime dependency on the compiler.

The subset uses [Tailwind CSS 3.4.17 scales](TAILWIND-LICENSE.txt) at 16 logical
pixels per rem. Supported utilities include flex direction, grow and shrink,
items, justify, hidden, relative and absolute positioning, edge offsets, inset,
padding, gap, width, height, size, min/max dimensions, overflow, background,
border color and width, rounded corners, opacity, text color, size and alignment,
normal and bold weight and italic. See [utilities.ts](src/compiler/utilities.ts)
for exact spellings. Later classes override earlier fields in the same layer.
Layers apply in order from base through hover, focus, active and disabled.
Unknown classes, stacked variants, arbitrary values and breakpoints fail the build.

## Schema

Each public data type has an ArkType validator of the same name. Import just the
type in code that only consumes validated data. Keep validation at data boundaries.

```ts
import { DisplayList, type Clip } from "@sandblaster/gui/schema";

const clip: Clip = {
    rect: { x: 0, y: 0, width: 320, height: 180 },
    radii: [0, 0, 0, 0],
};
const commands: DisplayList = DisplayList.assert([
    { kind: "rect", rect: clip.rect, clip, fill: 0x18181bff, radii: [8, 8, 8, 8] },
]);
```

Each module defines one scope and exports its types. A scope refers to types by name and
takes the ones from other scopes with `.import()`:

| Module | Scope | Contract |
|---|---|---|
| `src/schema/geometry.ts` | `$geometry` | Logical pixels, nonnegative sizes, insets, corner radii and resolved clips |
| `src/schema/style.ts` | `$style` | Sparse style declarations, state overrides, RGBA colors and text style |
| `src/schema/tree.ts` | `$tree` | Flat layout input with stable IDs, indexed styles and layout output |
| `src/schema/display.ts` | `$display` | Ordered rect, positioned text, image and shader commands |
| `src/schema/gpu.ts` | `$gpu` | GPU records: instances, glyph table, curves and view |

Two rules when you add a type:

- Write `"+": "reject"` in every object. A spread (`"...": "Base"`) does not inherit it.
- Put a rule across fields (`[{ ... }, ":", check]`) on the final type. A spread drops it.

Use `@sandblaster/gui/schema/gpu` for the GPU records. Pass `$gpu` to
`Sandblaster.create` or spread `$gpu.export()` into the application scope. Do not use
`$gpu.import()`: it makes the record names private, so WGSL cannot refer to the structs.
The linker test checks byte offsets and array strides without a GPU.

The layout tree is internal data. Applications will describe the UI in TSX
([ADR-0009](../../docs/gui/decisions/0009-user-api-and-reactivity.md)).
