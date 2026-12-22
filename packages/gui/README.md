# @sandblaster/gui

A GUI for WebGPU without a DOM: views in TSX with Tailwind classes compiled at build time,
CPU flex layout and one renderer for the browser and a native SDL3 window.
See the [GUI plan](../../docs/gui/plan.md) for stages and decisions.

```sh
cd packages/gui
bun run check
bun run build
```

## View

```tsx
import { Ui } from "@sandblaster/gui";
import { attach } from "@sandblaster/gui/browser";

const state = { gravity: 9.8 };
const View = () => <div class="flex-col gap-2 p-4 bg-surface">
    <span class="text-sm text-primary">Gravity {state.gravity.toFixed(1)}</span>
    <button class="px-3 h-9 bg-accent hover:bg-blue-600" onPress={() => { state.gravity = 9.8; }}>Reset</button>
</div>;

const ui = new Ui({ view: View, styles, text: (text, size, maxWidth, face) => fonts[face]!.layout(text, size, maxWidth) });
attach(ui, canvas); // input, see "Hosts" below
gui.render(pass, ui.frame({ width, height }), viewport); // in the frame of the game
```

Set `"jsx": "react-jsx"` and `"jsxImportSource": "@sandblaster/gui"` in `tsconfig.json`.
Bun takes these settings from the directory it is started in, not from the one with the file,
so files that Bun runs from elsewhere need `/** @jsxImportSource @sandblaster/gui */`.

`view` returns the elements for the current state. A component is a function from props to
elements and has no hooks. Change the state in a handler and the engine updates the view. After
changes made elsewhere call `ui.update()`. `ui.dirty` says that a new frame is due.

| Prop | Meaning |
|---|---|
| `class` | String literal, a condition between literals, or a constant of the same module |
| `style` | Numbers computed at run time: `grow`, `width`, `height`, `top`, `right`, `bottom`, `left` |
| `onPress` | Pressed and released on the element |
| `onDrag` | Called on press, each move and release with the position in the content area, also outside the element |
| `onNav` | Navigation event of the focused element or one inside it, with the player. Return `true` to stop there |
| `onKey` | Key press while focused. The element holds the keyboard, like a text field. Return `true` if used |
| `autofocus` | Takes focus when added to the view |
| `disabled` | No press, drag or focus, and the `disabled:` classes |
| `key` | Identity among siblings, for items that can be reordered |
| `popup` | Function returning elements that a press opens above everything, see [below](#popups) |
| `tooltip` | Function returning a hint that shows when the pointer or focus rests here, see [below](#tooltips) |
| `value`, `placeholder`, `onChange`, `onCommit` | Text field, see [below](#text-fields) |

`div`, `span` and `button` behave alike for now. An element holds either text or other
elements. Images and shaders have no element yet.

`Ui` keeps hover, press, focus and scroll offsets by the place of an element in the tree, or by
its `key`. A condition that shows or hides an element does not move its siblings. `hover:` and
`active:` apply to the topmost element under the pointer and its ancestors, as in CSS, and
during a press only to the pressed ones. `focus:` applies to the focused element alone; nothing
marks focus by default, so give controls something like `focus:ring-2 ring-primary`. There is
one pointer.

The engine has text fields, popups and tooltips. Other controls are made of plain elements, and
the application holds their state. [controls.tsx](examples/controls.tsx) has a slider, number
field, select, checkbox, search field and collapsible section to copy from, and
[tuning.tsx](examples/tuning.tsx) uses all of them.

### Popups

```tsx
<button class="w-32 h-7 px-2" popup={() => <div class="flex-col top-1 max-h-48 bg-surface overflow-scroll">
    {options.map(name => <button key={name} class="shrink-0 h-7 px-2 focus:bg-accent"
        autofocus={name === state.solver} onPress={() => { state.solver = name; }}>{name}</button>)}
</div>}>{state.solver}</button>
```

A press on an element with `popup`, or Enter on it, opens the elements that the function returns.
The engine remembers what is open, so the application needs no state for it. The example
controls include a complete [Select](examples/controls.tsx).

- **Place:** under the opener and at least as wide, unless a class gives the width. Nothing
  around the opener clips it. Without room below it opens upwards, and when neither side has
  enough, it shrinks to the larger one, so a long list needs `overflow-scroll`. `top-*` sets
  the distance from the opener.
- **Input:** an open popup takes all input, also over a game, except that gamepads stay with the
  game. Focus moves inside of it with the keys and with the pointer. It starts at the element with
  `autofocus`, or else at the first one.
- **Closing:** a press on something with `onPress` in the popup, a press outside, or Escape. The
  press outside does nothing else. Fields and sliders inside keep the popup open.

One popup can be open at a time, so a popup cannot open another one.

### Tooltips

```tsx
<div class="items-center h-9" tooltip={() => <span class="top-1 w-72 p-2 text-xs text-primary bg-surface">
    Pull towards the ground, in m/s².
</span>}>…</div>
```

A tooltip shows after the pointer has been on the element for half a second, or focus that was
moved there with keys, also when it is on something inside. Of nested tooltips the innermost one
shows. A press or a key hides it until the pointer or focus comes to another element. It is
placed like a popup, but input goes through it to what is below.

The engine has no clock, so the host calls `ui.tick(now)` with the time in milliseconds, after
each event and again after the number of milliseconds that it returned. `attach` does this.

### Text fields

```tsx
<input class="w-20 px-2 text-right" value={String(state.gravity)} onCommit={text => {
    const number = Number(text.replace(",", "."));
    if (text.trim() !== "" && Number.isFinite(number)) state.gravity = number;
}} />
<input class="grow px-2" value={state.filter} placeholder="Filter" onChange={text => { state.filter = text; }} />
```

An `input` is one line of text. While it has focus, the engine keeps the text, the caret and
the selection. There are two ways to receive the text:

- `onCommit` gets an edited text on Enter and when focus leaves. The field then shows `value`
  again, so a text that the application refused disappears.
- `onChange` gets the text after each edit. Store it, or what it should become: during editing
  the field shows `value`.

Escape brings back the text from before the edit. In an overlay Enter and Escape also give the
keyboard back to the game; in a modal UI focus stays. Focus selects all of the text, also after
a click. The next click places the caret, and dragging selects. Arrows, Home, End, Backspace and
Delete work with Shift and Ctrl as usual (Alt and Cmd on macOS), and Ctrl+A selects all. `onKey`
gets each key before the field does.

The natural width of a field is only its padding and border, so give it a width or `grow`.
A longer text scrolls to keep the caret visible. The caret does not blink, so a panel at rest
draws nothing. Characters missing in the font are not typed, and a pasted text loses only those.
Unfinished text of an input method shows underlined, and the application gets it when it is
finished. There is no undo, and phones with an on-screen keyboard are not supported yet.

### Input over a game

The `input` option says what a `Ui` takes from the game under it
([ADR-0011](../../docs/gui/decisions/0011-focus-and-input-for-game-overlays.md)):

| `input` | Pointer | Keyboard and gamepad |
|---|---|---|
| `"modal"` (default) | All | All. Focus stops at text fields, `onPress`, `popup`, `onKey`, and `onDrag` together with `onNav` |
| `"overlay"` | Over what it paints, during its own press, and all while a popup is open | Keys only while a popup is open or a text field or an element with `onKey` has focus |
| `"passive"` | None | None |

```ts
const ui = new Ui({ view, styles, text, input: "overlay", shortcuts: { F2: togglePanel } });
ui.nav("down", 1);    // from the gamepad of player 1, for modal UIs
```

Arrows, Tab, Enter, Space and Escape navigate. Shortcuts are listed by `KeyboardEvent.code`,
for keys without modifiers, and work under every policy. The GUI does not read gamepads: the input
layer of the game calls `nav`, which returns whether something reacted, so an unused `"back"` can
close the screen.

### Hosts

```ts
import { attach } from "@sandblaster/gui/browser";

const host = attach(ui, canvas);  // a game that draws ui.frame() in its own frame
const host = attach(ui, canvas, { redraw: draw }); // a page that draws only after a change
host.update();                    // instead of ui.update(), after changes made elsewhere
host.detach();
```

The host connects a `Ui` to the platform ([ADR-0010](../../docs/gui/decisions/0010-platform-host-and-native-window.md)).
In a browser it covers the pointer, wheel, keys, text, clipboard, cursor and tooltips. It gets the
events before listeners that the game has on `window` and stops the ones that the UI took, so the
game needs no changes. Three things to know:

- The canvas needs `touch-action: none` in CSS, and the UI spans all of it.
- During editing a hidden `<input>` has the focus of the page. A game that ignores keys typed into
  inputs, as kit does, ignores these too.
- The size of the canvas, the pixel ratio and the render pass stay with the application.

Another host, such as the one of the [SDL3 demo](examples/windowInput.ts), calls the methods itself
and reads what the UI needs after each event. The engine never calls the platform.

| In | |
|---|---|
| `pointer(action, point)` | `"move"`, `"down"`, `"up"`, and `"cancel"` when the pointer leaves the surface |
| `wheel(point, delta)` | In pixels, positive down |
| `key(event)` | Presses and repetitions, except the ones that an input method uses. A DOM `KeyboardEvent` fits |
| `text(text)` | The character of a key, text finished in an input method, or a paste |
| `compose(text, caret)` | Unfinished text of an input method, `""` when it is dropped |
| `copy()`, `cut()` | Return the selected text or `null` |
| `blur()` | Something else took the keyboard |
| `tick(now)` | Returns when to call it again |

| Out | |
|---|---|
| `dirty` | A new frame is due. Without a change `frame()` returns the same list |
| `editing` | The caret and the selected text while a field has focus, or `null` |
| `cursor` | `"text"`, `"default"`, or `null` where the pointer belongs to the game |

`pointer`, `wheel`, `key`, `text` and `compose` return whether the UI took the event. Do not pass
such an event to the game, but always pass key releases and `"cancel"`.

`bun run host` checks the browser host with real keys, pointer, clipboard and input method events
in Chromium, over a game and in a modal UI. Firefox and Safari are not tested.

### Styles

The styles come from the source of the view:

```ts
import { compileSheet } from "@sandblaster/gui/compiler";
import { collectClasses } from "@sandblaster/gui/compiler/collect";

const styles = compileSheet(files.flatMap(file => collectClasses(readFileSync(file, "utf8"), file)), themes);
```

`collectClasses` fails on a class that it cannot read from the source. [vite.config.ts](vite.config.ts)
runs this in the build and gives the browser only the result.

## SDL3 demo

On Linux x86-64 with a Vulkan driver and a running Wayland or X11 session, run
these commands from the repository root on NixOS. The first build fetches the
pinned Dawn archive and SDL3 headers and libraries.

```sh
bun install --cwd packages/vector --frozen-lockfile
nix shell nixpkgs#clang -c bun run --cwd packages/gui demo
```

Drag Gravity or type a number to edit the draft. Apply copies it to the displayed applied
value. Reset restores the draft to 9.8. Click Light or Dark or press T to switch
themes. Arrows or Tab move the focus, left and right change the focused slider, and
Enter or Space presses a button. Escape cancels typing or closes the window. Ctrl+C, X and V
use the clipboard. No game or physics engine is attached.

Use `smoke` in place of `demo` to present two frames, resize, switch themes
and save `dist/panel-0.png` and `dist/panel-1.png` under this package.
This needs a surface supporting CopySrc and SDL 3.4+ for PNG output.
After a build, rerun with `bun examples/window.ts` from this directory. Add `--tuning` for the
panel with all the controls.
Set `SDL_VIDEO_DRIVER=x11` to exercise X11 explicitly.

The demo shows [panel.tsx](examples/panel.tsx) with Intel One Mono data from Vector Lab.
It replays the display list in one render pass, with the same shaders and instance
data as the browser. It runs in Bun with a small Dawn bridge in `packages/native`.
A standalone scriptc build remains open.

## Browser demo

Run `bun run dev` for the same panel in a browser. `/?scene=tuning` shows a tuning panel with
all the controls. `/?scene=list` shows a scrolled list with rounded clipping and an overlapping
popup, `/list.html` the same screen in plain CSS. Mouse wheel scrolls. With `input=overlay`,
as in `/?scene=tuning&input=overlay`, the UI behaves as over a game: it reacts to the pointer and
to T, and leaves the other keys to the page unless a text field has focus.

## Native check

```sh
nix shell nixpkgs#clang nixpkgs#binutils -c bun run native
```

This compiles the demo views, `Ui`, layout, text layout and paint with scriptc, sends
them pointer, wheel, key and text events, and compares 206 display lists with Bun's, byte for
byte. It needs the dependencies of `packages/native`, but no GPU or window. Code
that [native/core.ts](native/core.ts) reaches must not import ArkType or the style
compiler at run time. Compiled styles are read from our own build output and are
not validated again. The warnings about copied props are expected: nothing changes
props after they are created. With JSX in the program scriptc ignores
`exactOptionalPropertyTypes`.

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
parent content area and take no space in flow. The `popup` of a node is laid out next to
its box and comes after the whole tree in the result. Use `shrink-0` for fixed items
in a scrollable list. Scroll input and painting clipped glyphs remain separate
from computing geometry. No wrapping of flex items, margins, grid or baseline alignment.

Run `bun run compare` here to check the panel against independent HTML/CSS
in Chromium via `tools/frames.ts`. The page has the same elements in the same order
as [panel.tsx](examples/panel.tsx), with the list of the select open and placed by CSS anchor
positioning. It checks the bounds of all of them within 0.25 logical pixels and compares
line starts in a separate wrapping fixture at 400 and 760 px wide, DPR 1 and 2. Painted
text lines, including a centered paragraph, must start within 0.25 px of the browser's and
sit within 1 px vertically, since Chrome rounds font metrics to whole pixels. Captures and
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
border color and width, rings, rounded corners, opacity, text color, size and alignment,
`whitespace-nowrap`, normal and bold weight and italic. See [utilities.ts](src/compiler/utilities.ts)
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

The layout tree is internal data. Applications describe the UI in TSX (see View above and
[ADR-0009](../../docs/gui/decisions/0009-user-api-and-reactivity.md)).
