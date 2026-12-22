# ADR-0011 — Focus and input for UI layered over a game

Status: **proposed**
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
