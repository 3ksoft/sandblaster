# ADR-0009 — User API and reactivity

Status: **accepted**
Date: 2026-12-22

## Context

Applications need a way to describe the UI and to update it when state changes. Constraints:

- The engine core must compile with scriptc. Closures, dynamic objects and heavy polymorphism
  looked like the likely problems.
- A static UI should not repaint; a changed label should not re-lay out the whole window when its
  size did not change.
- Focus, hover, caret and scroll state must survive updates, keyed by stable element identity.
- Accessibility (AccessKit) needs stable node IDs and incremental tree updates.

## Options

1. **TSX with signals, retained tree.** Components run once; signals update specific properties
   and set dirty flags (style, layout, paint, a11y). Fine-grained and efficient. Needs a JSX
   runtime and a signal graph.
2. **`view(state) → tree` rebuilt on change, retained engine state by key.** Simple, immediate-mode
   feel for the author; the engine diffs or simply re-lays out. Costs a rebuild per change.
3. **Imperative retained API** (create nodes, set properties). Easiest for scriptc, least pleasant
   to write; could be the layer that options 1 and 2 compile to.

## What we measured

scriptc 0.6.0 does not limit the choice:

- Style resolution, layout, text layout and paint compile completely. Their display lists are
  identical to Bun's, byte for byte (`bun run native` in `packages/gui`).
- Minimal versions of all three options also compiled completely and printed what Bun printed:
  signals with computed values and effects, `view(state)` with handlers as closures, and TSX with
  function components and typed props.

A full rebuild of style, layout and paint, with nothing cached, one core of a desktop CPU:

| Nodes | Native | Bun |
|---|---|---|
| 18 (the demo panel) | 0.09 ms | 0.13 ms |
| 341 | 1.6 ms | 2.0 ms |
| 1021 | 4.9 ms | 5.6 ms |

Running `view` and turning its elements into layout nodes adds about 1 ms at 1021 nodes, in both.

## Decision

Option 2, written in TSX.

- `view` is a function of the application's state. It returns a new tree of plain elements and has
  no hooks. Components are functions from props to elements.
- The application changes its state in handlers and asks for an update. The engine then runs `view`
  and recomputes style, layout and paint in full. Without an update or input nothing runs, so a
  static UI does not repaint.
- The engine keeps hover, focus, pointer capture and scroll between updates. An element is
  identified by its place in the tree, or by `key` among its siblings when they can move.
- Class strings in TSX are literals, so the build can collect and compile them
  ([ADR-0008](0008-tailwind-subset-compiled.md)).

## Consequences

- There is no dependency tracking to get wrong. Mutating a plain object is enough, which fits
  tuning panels that edit the game's own objects.
- A handler called by the engine counts as a request for an update. The application asks for one
  itself only after changes made elsewhere, such as a panel that shows values the game changes.
- A changed label does re-lay out the whole root. At a few hundred nodes this costs 1 to 2 ms on
  a change, which the measurements above say we can afford on a desktop. Phones are not measured.
- Continuous animation or thousands of nodes would pay that on each frame. The first remedies are
  virtualized lists and reuse of text layout. Signals can be added later over the same elements,
  and that would need a new ADR.
