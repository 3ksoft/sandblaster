# ADR-0013 — The tuning panel is the first real target

Status: **proposed**
Date: 2026-12-21

## Context

A GUI engine designed against a made-up demo tends to miss what real screens need. The tuning
panel is the most repeated piece of UI in the games: bosho-rush, bosho-trash, cloud-compute,
miura-ori, mniam, powidok, redecathlon, theminer, twierdza and zyzio each have their own
`tuningPanel.ts` (350–600 lines), most with a `tuningStore.ts` (about 70 lines). The copies have
diverged: mniam's panel differs from each of five others in 220–340 lines. How much of that is
per-game tables and how much is drifted logic has not been checked.

What the panel does (mniam's version):

- one row per leaf of the game's `TUNING` object: number as slider plus field with a range that
  grows with the value, boolean as checkbox, string as select from options, number array as fields;
- changed values highlighted, counts per section, undo per row, reset all, copy the diff as text
  to paste into `tuning.ts`;
- how a change applies: immediately, through a debounced hook (respawn, engine), or after a world
  restart, with a badge and a highlighted restart button;
- overrides saved in localStorage with the code value they were made against; when the code value
  changes, the code wins;
- tooltips from the comments in `tuning.ts`, a filter, remembered open sections, F2 to toggle,
  focus released to the game after clicks, polling for changes made elsewhere, game buttons in
  the footer.

## Decision

The tuning panel is the first real consumer of the GUI engine, and the widget set of stage 4 is
what it needs. It is built in two halves:

1. **Model**, independent of the GUI engine and extracted first into kit: leaves, store, diff and
   copy, apply scheduling, doc comments, range heuristics. Apply, range and option metadata get
   typed paths (template literal types over the tuning object, or a scope) instead of untyped string
   keys, where a typo is silently ignored today. The existing DOM view stays as the first view.
2. **View** on the GUI engine, compared with the DOM view in frames until it can replace it.

## Consequences

- The model brings value before the engine exists: ten copies become one, and games migrate one
  at a time.
- The panel forces the hard widgets early: scroll with clipping, a number field with real text
  editing, a select popup above everything, slider dragging, tooltips, and the overlay focus policy
  ([ADR-0011](0011-focus-and-input-for-game-overlays.md)).
- Reading `tuning.ts` source as text (`?raw`) is a Vite feature. Doc comments become an optional
  input of the model so that games without Vite, and native builds, still work.
