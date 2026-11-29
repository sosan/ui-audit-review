# Native audit rubric

Use this rubric only when `audit.platform` is `ios`, `android` or `adaptive`.
Read the matching platform reference before scoring:

- `ios.md` for SwiftUI/UIKit.
- `android.md` for Compose/Views/React Native/Flutter on Android.
- Both for `adaptive`.

This is a source audit. Chrome MCP, Lighthouse, axe CLI and browser scanners
do not apply. Simulator/device evidence and profiler traces are optional and must
be named explicitly when available.

## Five dimensions, 0–4

### 1. Accessibility

VoiceOver/TalkBack labels, traits/roles/states, traversal order, focus after
navigation, Dynamic Type/text scaling, 44 pt iOS / 48 dp Android targets, Reduce
Motion and contrast in light/dark appearance.

- 0: screen reader path unusable.
- 1: major unlabeled controls, broken focus or no scaling.
- 2: partial labels, order/scaling breaks in meaningful flows.
- 3: good, with isolated gaps.
- 4: labelled, ordered, scalable, high-contrast and motion-aware throughout.

### 2. Performance

Startup work before first frame, main-thread blocking, list virtualization,
scroll/gesture jank, unnecessary recomposition/rerenders, image decoding/cache,
JS bundle or binary weight and unused dependencies.

- 0: janky or blocked throughout.
- 1: slow launch, unvirtualized lists or pervasive main-thread work.
- 2: partial optimization with significant hot-path gaps.
- 3: good with minor measurable improvements.
- 4: fast launch, smooth scrolling, lean rendering and bounded memory work.

Use source evidence or a profiler trace when available. Do not invent frame times.

### 3. Appearance and theming

Semantic system colors, Material roles/design tokens, light/dark parity, Android
Dynamic Color with a static fallback, contrast, and platform materials rather than
hand-rolled imitations.

- 0: hard-coded colors and one appearance.
- 1: minimal tokens, major dark/light gaps.
- 2: tokens exist but are inconsistent or incomplete.
- 3: mostly semantic with isolated drift.
- 4: semantic tokens, both appearances first-class, platform materials used well.

### 4. Platform conformance

Score against `ios.md`, `android.md`, or both. Check system back gestures,
insets, keyboard behavior, native navigation, platform controls, icon family,
web-shaped controls and system/design-system drift.

- 0: reads as a web port.
- 1: three or more major platform violations.
- 2: one or two noticeable violations.
- 3: mostly native with subtle issues.
- 4: fluent native behavior a platform user can trust.

### 5. Adaptivity

Size classes/window size classes, iPad/tablet layouts, orientation, keyboard/IME,
Split View/multi-window and foldable posture where relevant.

- 0: one fixed screen size.
- 1: major tablet, landscape or keyboard breakage.
- 2: partial adaptation with meaningful edge cases.
- 3: good adaptation with isolated gaps.
- 4: intentional behavior across sizes, orientations and windowing.

## Severity and evidence

Use P0–P3 as in the web audit. A P0/P1 still needs `file:line` evidence or
reproduction steps plus a saved artifact (simulator screenshot, accessibility
snapshot, profiler trace or measurement). A source-only audit may use
`verified: source` for every finding, but must list simulator/device behavior in
`audit.not_tested` when it was not run.

Native finding kinds are `accessibility`, `performance`, `theming`, `conformance`
and `adaptivity`; `usability` and `visual` remain available for cross-cutting
observations.

## Native positive findings

Record semantic colors, native navigation, correct system gestures, stable
Dynamic Type, virtualized lists, good window-size handling and screen-reader
labels that should be preserved. Do not reduce the score for features that are
out of scope; put them in `not_tested`.
