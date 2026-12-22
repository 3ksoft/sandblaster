# ADR-0009 — User API and reactivity

Status: **open** (decide at the start of stage 4)
Date: 2026-12-21

## Context

Applications need a way to describe the UI and to update it when state changes. Constraints:

- The engine core must compile with scriptc; closures, dynamic objects and heavy polymorphism are
  the likely problems there, and nobody has measured them yet.
- A static UI should not repaint; a changed label should not re-lay out the whole window when its
  size did not change.
- Focus, hover, caret and scroll state must survive updates, keyed by stable element identity.
- Accessibility (AccessKit) needs stable node IDs and incremental tree updates.

## Options

1. **TSX with signals, retained tree.** Components run once; signals update specific properties
   and set dirty flags (style, layout, paint, a11y). Fine-grained and efficient. Needs a JSX
   runtime and a signal graph, and depends on closures working well under scriptc.
2. **`view(state) → tree` rebuilt on change, retained engine state by key.** Simple, immediate-mode
   feel for the author; the engine diffs or simply re-lays out. Costs a rebuild per change, cheap
   for panels of a few hundred elements.
3. **Imperative retained API** (create nodes, set properties). Easiest for scriptc, least pleasant
   to write; could be the layer that options 1 and 2 compile to.

## What to do before deciding

Run the stage 7 early check: compile the engine core and a sample screen with scriptc, compare
its display list with Bun's. Try a minimal signal implementation and a minimal JSX runtime in the
same build. Then pick, recording what scriptc accepted.

Whatever is chosen, dirty flags (style, layout, paint, a11y) exist in the engine so that an
unchanged UI does not paint.
