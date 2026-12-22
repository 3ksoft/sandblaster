# ADR-0010 — Platform host and native window

Status: **accepted** (browser side in stage 4, native side in stage 7)
Date: 2026-12-22

## Context

Something must give the engine input events, time, text input (IME), the clipboard and the cursor
shape, and own the window, the GPU surface and the pixel ratio. There are three kinds of hosts:

- **A game in the browser**, the first real target ([ADR-0013](0013-first-target-tuning-panel.md)).
  It already has a canvas, a device, a frame loop and its own listeners on `window`. Kit's `Input`
  skips keys typed into DOM inputs, and it has an option to ignore pointer events over the UI.
- **A page with only our UI**, such as the demo.
- **A native window.** The [SDL3 experiment](../../../packages/gui/README.md#sdl3-demo) presents
  with Dawn on Wayland and X11 and passes resize, pointer, wheel and key events to `Ui`.

Before this decision `Ui` took events through methods and reported `dirty`, with no reference to a
platform. A field took characters from key events, so input methods, dead keys and the clipboard did
not work, and neither did the SDL numeric keypad.

## Options

How the engine and the platform meet:

1. **A `PlatformHost` interface that the engine calls** for frames, time, clipboard and cursor. Each
   host implements all of it, a game too, although it already has most of these things.
2. **The host drives the engine.** Events go in through methods of `Ui`, and what the engine wants
   comes out as values that the host reads after each event. The engine never calls the platform.

How text gets into a field in the browser:

1. **A visible or overlaid DOM input that edits the text.** The browser then has one editor and the
   native build another one, with different behavior.
2. **`EditContext`**, made for text drawn on a canvas. Only Chromium has it.
3. **A hidden DOM input as the source of text.** The engine edits, and the input only receives
   characters, compositions and clipboard events.

## What we measured

A page with a canvas, a hidden input and listeners like those of kit, in headless Chromium 158 with
key, pointer and IME events sent over the DevTools protocol:

- A listener on the canvas (pointer, wheel) and a capturing one on `window` (keys) runs before the
  game's. After `stopPropagation()` the game does not see the event, but still gets the key release.
- `copy`, `cut` and `paste` reach a focused input that is empty.
- A composition arrives as `compositionupdate` events with the whole unfinished text, and
  `compositionend` with the final one.
- `preventDefault()` on a key press also stops its character.

Firefox and Safari are not measured. Safari was reported not to send `copy` without a selection.
`bun run host` in `packages/gui` repeats these checks on the finished host.

## Decision

**The host drives the engine** (option 2). `Ui` gets these additions, which are the whole contract
next to today's `pointer`, `wheel`, `key`, `nav`, `tick`, `dirty` and `frame`:

```ts
ui.text("ą");            // typed, composed or pasted text
ui.compose("にほ", 2);   // unfinished composition with its caret, "" when it ends
ui.copy(); ui.cut();     // the selected text, or null
ui.blur();               // keyboard focus went elsewhere: commits the edited text

ui.editing;              // { caret: Rect, selected: string } while a field has focus, or null
ui.cursor;               // "text", "default", or null where the pointer belongs to the game
```

- `key()` no longer types. Characters come only through `text()`, the same way on each platform.
- Text that comes after a key which a handler or a shortcut has used is dropped. Otherwise a
  shortcut that opens a panel would type its own letter into the first field.
- `frame()` returns the previous display list when nothing changed, so a game can call it on every
  frame.

**The browser host only connects input.** `@sandblaster/gui/browser` exports one function:

```ts
const host = attach(ui, canvas, { redraw });
host.update();   // after changing the state outside the handlers of the view
host.detach();
```

- It listens as measured above and stops the events that the UI took, so a game needs no changes in
  its own input code. Events of other DOM elements over the canvas are left alone.
- It focuses a hidden input while a field is edited (option 3) and places it at the caret, where
  input methods open their window. The input holds the selected text, so that `copy` also works
  where it needs a selection. A game that skips keys typed into DOM inputs ignores it already.
- `redraw` is for pages that draw on demand. The host calls it at most once per animation frame and
  sets the timers for `tick`. A game leaves it out and draws the UI in its own frame.

**Whoever owns the GPU device owns the canvas size, the pixel ratio and the pass.** The host does not
touch them and `createGuiRenderer` keeps taking a pass from the caller.

**The GUI does not read gamepads.** Kit's `Input` already assigns pads to players, handles stick
thresholds and rebinding, and turns presses into navigation events for its screens. It calls
`ui.nav()`. Its `pads` and `target` options also accept a source other than the DOM. The tuning
panel is an overlay, where pads stay with the game, so the first UI that needs them is kit's
screens in stage 6, and gamepads are checked there.

**SDL3 is the native windowing library.** It has text input and composition events, the clipboard,
system cursors and gamepads, and the experiment has shown that Dawn presents to its windows. Its
bridge calls the same methods of `Ui`.

## Left for later

- Several roots over one canvas, asked from the top down ([ADR-0011](0011-focus-and-input-for-game-overlays.md)).
  A stack can have the same methods as `Ui`, so hosts will not change.
- On-screen keyboards on phones and undo in fields.
- Render passes in the scriptc bindings, required for a native executable (stage 7).

## Consequences

- No browser API appears in the engine core, and tests drive a `Ui` without a fake platform.
- There is one text editor, and scriptc compiles it. We maintain what a DOM input would give for
  free, such as undo.
- A second UI library or DOM panel on the same page keeps working, because the host takes only
  events of its canvas and keys that no other DOM input has.
