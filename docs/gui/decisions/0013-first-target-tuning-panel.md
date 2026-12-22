# ADR-0013 — The tuning panel is the first real target

Status: **accepted**
Date: 2026-12-22

## Context

A GUI engine designed against a made-up demo tends to miss what real screens need. The tuning
panel is the most repeated piece of UI in the games: ten of them have their own `tuningPanel.ts`
(5205 lines together), and eight of these a `tuningStore.ts` (593 lines). Each also has about 30
lines of CSS.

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

## What the copies have in common

**Eight are one program**: bosho-rush, bosho-trash, miura-ori, mniam, powidok, redecathlon, theminer
and twierdza. Without the tables each has about 440 lines, and they differ in:

| | |
|---|---|
| Tables | How a change applies, slider ranges, options of selects |
| Names | Storage keys, the title of the copied text, sections open at first |
| Ways to apply | bosho-trash has no respawn. miura-ori rebuilds a mesh. In twierdza, new tanks get the values without a respawn, and one value needs a page reload |
| Buttons | Restart and respawn, in mniam also cheats and saving the game |
| One-off additions | powidok shows the first sentence of the comment under each row. bosho-trash limits one value and renames old paths in the store. miura-ori can remove the panel |

Seven of the eight stores differ at most in the storage key and comments. The eighth has the renames
and the limit of bosho-trash.

**zyzio** and **cloud-compute** list their settings with labels, sections and ranges instead of
walking an object. cloud-compute takes the list from the `ui` metadata of its ArkType schema, edits
two objects, and its code values change with the map. Neither cloud-compute nor miura-ori uses salina.

**Faults that copying has spread:**

- Typing in the filter replaces the remembered open sections, in all eight. Checked on the panel of
  bosho-rush: `time player` becomes `world` after a filter is typed and cleared. Only cloud-compute
  has fixed it.
- In powidok, redecathlon, theminer and twierdza nothing calls `restarted()`, so the restart button
  stays highlighted after a restart.
- theminer has 16 table entries for values that it does not have, left over from mniam. mniam has one.

## Decision

The tuning panel is the first real consumer of the GUI engine. It is built in two halves.

### 1. Model

It goes to `packages/kit` (`@sandblaster/kit`), which starts with it and receives the rest of kit in
stage 6 ([ADR-0001](0001-gui-and-kit-live-in-sandblaster.md)). Games without salina can use it too.
It has no DOM and no GUI engine in it.

```ts
// tuning.ts: overrides apply before the rest of the game reads the values
export const TUNING = { … };
export const TUNING_DEFAULTS = restoreTuning("mniam", TUNING);

// in development only
const tuning = createTuning({
	name: "mniam", values: TUNING, defaults: TUNING_DEFAULTS, comments: source,
	kinds: {
		respawn: { badge: "↻", hint: "Respawns both players", delay: 350, run: () => game.requestRespawn() },
		engine: { delay: 80, run: () => game.requestEngineTuning() },
		restart: { badge: "R", hint: "Applies after a world restart (F9)" },
	},
	apply: { "player.radius": "respawn", "world.seed": "restart" },
	ranges: { "world.seed": [0, 999, 1] },
	options: { "player.controller": ["wheel", "foot"] },
	actions: [{ label: "Restart world (F9)", kind: "restart", run: () => game.requestRestart() }],
});
game.onRestart = () => tuning.applied("restart");
```

- **Kinds belong to the game.** A kind with `run` applies by itself after a delay. One without it
  waits for `applied(kind)`, and until then the action of that kind is highlighted.
- **The tables stay as they are, but typed** by the paths of `TUNING`. A wrong path, an unknown kind
  and options for a number are compile errors. In a prototype this caught the leftovers in theminer
  and mniam, and checking both objects (507 and 804 values) took 0.1 s.
- **A list of settings can replace the walk over the object**, for zyzio and cloud-compute.
  `tuning.rebase(name, defaults)` switches the code values and the storage with the map.
- The filter and the open sections are in the model, so both views behave the same.
- Settings and saved overrides are described in one ArkType scope, used only for types.
  `restoreTuning` is in the released game too, and must not bring ArkType into its bundle. A saved
  value counts when it has the type of the code value, as today. Limits and renames are options of
  `restoreTuning`.

### 2. View

The DOM view of mniam moves to kit with its CSS, once, so games can migrate before they get the new
view. The view on the GUI engine follows, and the DOM view goes when the new one is equal in frames
and in use.

The GUI view draws on **its own canvas above the game**, with input from the game's canvas. A game
chooses the resolution of its canvas, and mniam has a setting that lowers it for speed, which would
blur the text of a panel drawn there. The panel then also needs nothing from the game's renderer.

## Open for the GUI view

- **Rows outside the visible part must not be built.** On the CPU, one frame of our tuning example
  takes 6 ms with 40 rows open, 16 ms with 200 and 62 ms with 800. mniam has 804 values, and a filter
  opens many sections at once. The time is spread over the view, styles, layout and paint, so there is
  no single place to fix.
- How the panel gets the pointer where a game has DOM elements between the two canvases.

## Consequences

- Ten copies become one, and games migrate one at a time. A game keeps its tables, kinds and buttons,
  about 50 to 200 lines.
- Migration fixes the faults above.
- Games depend on another package of sandblaster by `link:`, as twierdza does on `packages/net`, and
  get its `dist/`.
- The panel forces the hard widgets early: scroll with clipping, a number field with real text
  editing, a select popup above everything, slider dragging, tooltips, and the overlay focus policy
  ([ADR-0011](0011-focus-and-input-for-game-overlays.md)).
- Reading `tuning.ts` source as text (`?raw`) is a Vite feature. Comments are an optional input of
  the model so that games without Vite, and native builds, still work.
