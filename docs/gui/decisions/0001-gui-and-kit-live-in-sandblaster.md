# ADR-0001 — GUI and kit live in sandblaster

Status: **accepted**
Date: 2026-12-21

## Context

Games need UI that does not depend on the browser DOM: HUDs, menus, pause and controls screens,
tuning panels, and later editors. Native executables built with scriptc have no DOM at all.

Today the shared game UI is `@salina/kit` in `~/Projects/salina/packages/kit` (about 2000 lines:
input with gamepads and rebinding, button glyphs, controls view, screen stack, character cards).
It uses only the DOM and the Gamepad API, nothing from physics. mniam and theminer import it.
Its `package.json` already names it `@sandblaster/kit`.

Not every project built on sandblaster uses salina. Krystal, pirapitinga and some games use
sandblaster directly.

## Decision

The GUI engine is built in sandblaster as `packages/gui` (`@sandblaster/gui`).
Kit moves from salina into sandblaster and is rebuilt on the GUI engine (plan, stage 6).
Neither depends on salina. A project uses them with sandblaster alone.

## Consequences

- Salina keeps physics, rendering of the simulation and the sandbox editor. Its games import kit
  from sandblaster after the move; salina's CHANGELOG gets a migration note.
- Sandblaster ships `dist/` to consumers, while salina is consumed as source. Kit becomes a built
  package too: a change reaches games after `bun run build`.
- The GUI engine may use sandblaster's own facilities (scope, linker, artifacts, Sandometer), but
  the engine core (style, layout, text layout) stays free of GPU types so it can be tested without
  a device and compiled with scriptc.
