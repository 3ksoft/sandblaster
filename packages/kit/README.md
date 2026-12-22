# @sandblaster/kit

Shared parts of games, without salina or physics. It starts with the tuning panel; input, button
glyphs and screens of `@salina/kit` come later ([plan](../../docs/gui/plan.md), stage 6).

```sh
cd packages/kit
bun run check   # types and tests of the model
bun run build   # dist/ for games
bun run dev     # example page
bun run dom     # checks the panel on that page with real input in Chromium
```

A game links the package by path: `"@sandblaster/kit": "link:../../sandblaster/packages/kit"`.

## Tuning

A panel for the numbers of a game. It changes them in the running game, remembers the changes in the
browser, and copies them as text for pasting into the code.

The game keeps its values in one object. `restoreTuning` puts the saved changes into it, so it must run
before other code reads the values. It returns a copy of the values from the code:

```ts
// tuning.ts
import { restoreTuning } from "@sandblaster/kit/tuning";

export const TUNING = {
	world: {
		/** The same seed makes the same level. */
		seed: 230,
	},
	player: { speed: 6, controller: "wheel" as "wheel" | "foot" },
};
export const TUNING_INITIAL = DEV ? restoreTuning("mygame", TUNING) : TUNING;
```

```ts
import { Tuning } from "@sandblaster/kit/tuning";
import { showTuning } from "@sandblaster/kit/tuning/dom";
import source from "./tuning.ts?raw";

const tuning = new Tuning({
	name: "mygame", values: TUNING, initial: TUNING_INITIAL, source,
	kinds: {
		respawn: { badge: "↻", hint: "Respawns the player", delay: 350, run: () => game.respawn() },
		restart: { badge: "R", hint: "Applies after a world restart (F9)" },
	},
	apply: { "player.controller": "respawn", "world.seed": "restart" },
	ranges: { "world.seed": [0, 999, 1] },
	options: { "player.controller": ["wheel", "foot"] },
	actions: [{ label: "Restart world (F9)", hint: "Builds the level again", kind: "restart", run: () => game.restart() }],
	state: { open: true, sections: ["player"] },
});
game.onRestart = () => tuning.applied("restart");
showTuning(tuning, { side: "left", shortcut: "F2" });
```

- **Settings** are the numbers, booleans, texts and arrays of numbers in the object. The first key is
  the section. `settings` replaces this with a list that has its own labels and sections.
- **`source`** is the text of the file. Comments above the keys become hints. It expects formatted code
  with one key per line.
- **`kinds`** say how a change reaches the game, and `apply` gives a kind to values. The game reads
  values without a kind all the time. A kind with `run` applies by itself, `delay` ms after the last
  change. One without it waits until the game calls `applied()`, and until then the action of this kind
  is highlighted.
- **`apply`, `ranges` and `options`** accept only paths that exist in the object, so a typo or a
  leftover is a compile error.
- **A saved change counts only for the value in the code that it was made against.** After a change in
  the code, the code wins.
- Changes made by the game or in the console are shown and saved, but not applied.

`Tuning` has no DOM in it, and `showTuning` is one view of it. `showTuning` returns a function that
removes the panel. Its elements have the IDs `tuning` and `tuning-toggle`, and `body` has the class
`tuning-open` while the panel is open. The styles come first in the page, so those of the game win.

The types come from the scope in [schema/tuning.ts](src/schema/tuning.ts). The model imports only the
types, so ArkType does not get into the bundle of a game.
