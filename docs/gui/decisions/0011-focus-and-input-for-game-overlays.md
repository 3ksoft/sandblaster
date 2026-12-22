# ADR-0011 — Focus and input for UI layered over a game

Status: **accepted** (2026-12-22, with the details in the last section)
Date: 2026-12-21

## Context

Most of our UI sits on top of a running game, not in a standalone window. The tuning panels show
what that requires: after a click on a slider, button or checkbox the panel gives focus back, or
player 2's arrow keys and the space bar would drive the panel. Number fields keep focus until
Enter or Escape. F2 toggles the panel without the game seeing it.

Kit's screens (`ScreenStack`, `CardScreen`, `MenuScreen`) are navigated with `UiNav` events
(up, down, left, right, confirm, back, tab, close, skip) from any player's gamepad or keyboard,
translated by the game's input layer. Mouse clicks act directly.

Desktop toolkits assume the UI owns the keyboard and focus moves with Tab only.

## Decision

- Each UI root declares an input policy: **modal** (takes all input while shown, like a pause
  menu), **overlay** (takes pointer input over its area; keyboard only while a text field is
  focused), or **passive** (display only).
- Controls other than text fields release keyboard focus after pointer interaction in overlay roots.
- Navigation is event based: the engine accepts `UiNav`-style events from the game's input layer
  and moves focus spatially (nearest focusable element in the direction) as well as in tab order.
  Several players may navigate the same modal root.
- Global shortcuts (such as F2) are registered with the engine and consumed before the game sees them.

## Consequences

- The game's input layer and the UI share one event source through the platform host
  ([ADR-0010](0010-platform-host-and-native-window.md)); there is no DOM focus to fight with.
- Spatial navigation needs the `LayoutBox[]` of focusable elements, which layout already provides.
- Kit's screens port to the engine without changing how games drive them.

## Details settled by the implementation

- One `Ui` is one root with one policy. Its input methods return whether it took the event. With
  several roots the host asks from the top down, and the game gets what nobody took. Key releases
  and pointer cancellations always reach the game, or a held key would stick.
- The area of an overlay is what it paints: a background, a border or a control. Its transparent
  containers and bare labels let the pointer through. A press belongs until release to the side
  where it began.
- A text field holds the keyboard, and so does an element with `onKey`, such as a prompt for a new
  key binding. While it has focus the game sees no key, also those that the element does not use. In
  an overlay Enter, Escape or a press elsewhere gives the keyboard back.
- A field commits its text on Enter and when focus leaves, whatever moves it, and Escape drops the
  text. A field that the application disables or removes during editing drops it as well.
- An open popup, such as the list of a select, takes the pointer and the keyboard under every
  policy until it closes. Otherwise Escape would pause the game instead of closing the list, and a
  press beside the list would shoot. That press only closes the popup. Gamepads stay with the game
  in an overlay, as always.
- A tooltip takes no input under any policy: the pointer reaches what is under it. A press or a
  key hides it. The host passes the time to `tick()`, so the engine needs no clock or timer.
- In a modal root focus also stops at elements with `onPress` and at sliders (`onDrag` with
  `onNav`). A press moves focus there. A press beside them ends typing but keeps the selection of
  a menu.
- `nav()` returns whether something reacted. The caller closes a screen on an unused "back", as
  `ScreenStack` does today. Events go to `onNav` from the focused element up to the root, and only
  then to the engine. All players share one focus.
- Directions take the closest control ahead. A sideways gap counts double, and up and down wrap.
- Shortcuts belong to a root and work under every policy, but an element that holds the keyboard
  gets the key first. Typing a letter does not trigger a shortcut on it.
