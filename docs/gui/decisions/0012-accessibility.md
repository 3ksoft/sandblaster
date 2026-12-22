# ADR-0012 — Accessibility through a semantic tree, AccessKit later

Status: **deferred** (until stage 8)
Date: 2026-12-21

## Context

A canvas-drawn UI is invisible to screen readers unless it publishes an accessibility tree.
[AccessKit](https://accesskit.dev/) does this on Windows, macOS and Linux and has a C API.
In the browser, a hidden DOM mirror can serve screen readers.

## Decision

Build nothing for platform accessibility before stage 8, but keep it possible from the start:

- elements are semantic (button, label, text input, list, dialog…), not anonymous boxes;
- every element has a stable ID and an accessible name, either from its text or given explicitly;
- the engine can produce an accessibility tree (role, name, bounds, state, value) from the element
  tree and layout, and mark it dirty when those change.

## Consequences

- The tree is useful before stage 8 as a debug overlay and for tests that find elements by role
  and name.
- Stage 8 adds AccessKit in native builds and decides whether to mirror the tree into the DOM in
  browsers.
