# ADR-0010 — Platform host and native window

Status: **open** (interface in stage 4, native side in stage 7)
Date: 2026-12-21

## Context

Outside the browser something must provide a window, a surface to present to, input events,
time, the clipboard, text input (IME), the cursor shape and the pixel ratio.

`packages/native` builds TypeScript into Linux executables with scriptc and Dawn. It supports
buffers, textures, samplers, compute pipelines and copies. Render pipelines, render passes and
surface presentation are still missing from the scriptc bindings.

The [SDL3 experiment](../../../packages/gui/README.md#sdl3-demo) uses a separate
Bun FFI bridge in `packages/native/native/window.cpp`. It presents directly to
Wayland and X11 surfaces with Dawn, handles resize, pointer, wheel and key events and
waits between redraws. It tests the native path before the shared host API.

## Decision (interface)

The engine talks to its environment only through a `PlatformHost` interface: frame requests,
time, pointer, keyboard and gamepad events, text input start and stop with a caret rect,
clipboard, cursor, pixel ratio, and the surface to render into.

## Open questions for the native side

- Windowing library: SDL3, GLFW or direct Wayland/X11. SDL3 also gives gamepads, IME events and
  clipboard, which the others do not all cover.
- Surface creation through Dawn for the chosen windowing library.
- Render passes and pipelines in the native bindings; required before any native GUI.
- Event loop ownership: the host drives frames and the engine sleeps when nothing is dirty.

## Consequences

- No browser API appears in the engine core; the browser host is one implementation.
- Kit's input layer (gamepads, keyboard, rebinding) gets its events from the host, so it works
  natively after the move (plan, stage 6).
