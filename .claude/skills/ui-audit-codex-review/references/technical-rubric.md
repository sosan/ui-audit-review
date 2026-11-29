# Technical audit rubric (code level)

Deterministic, verifiable checks. Score each dimension **0–4**; total **/20**.

| Band | Score |
|---|---|
| Excellent | 18–20 (minor polish) |
| Good | 14–17 (address weak dimensions) |
| Acceptable | 10–13 (significant work needed) |
| Poor | 6–9 (major overhaul) |
| Critical | 0–5 (fundamental issues) |

Severity tags:

- **P0 Blocking** — prevents task completion. Fix immediately.
- **P1 Major** — significant difficulty or WCAG AA violation. Fix before release.
- **P2 Minor** — annoyance, workaround exists. Fix next pass.
- **P3 Polish** — no real user impact. Fix if time permits. Keep these few.

This is a code-level audit, not a design critique. Check what is measurable and verifiable in the implementation. Every P0/P1 needs `file:line` or reproduction steps, and a `verified` field saying which of the two it has.

---

## 1. Accessibility (a11y)

Check for:

- **Contrast**: text < 4.5:1, large text < 3:1, AAA target 7:1. Measure in both themes.
- **Motion sensitivity**: `prefers-reduced-motion` needs an intentional alternative that preserves state change and hierarchy. Flag a global `0.01ms` kill that destroys useful feedback, flashing above threshold, and motion that blocks focus, reading or task completion.
- **ARIA**: interactive elements without roles, labels, states; wrong roles; missing `aria-expanded`/`aria-selected`/`aria-current`.
- **Keyboard**: missing or invisible focus indicators, illogical tab order, keyboard traps, focus lost after updates, dialogs without focus containment and restore.
- **Semantics**: heading hierarchy skips, missing landmarks, clickable `div`s instead of `button`/`a`.
- **Alt text**: missing, duplicated, or decorative images announced.
- **Forms**: inputs without labels, errors not tied to fields (`aria-describedby`), missing required indicators, disabled submit with no explanation.

Score: 0 = inaccessible (fails WCAG A) · 1 = major gaps · 2 = partial · 3 = good (AA mostly met) · 4 = excellent (AA fully met, approaches AAA).

## 2. Performance

Check for:

- **Layout thrashing**: read/write of layout properties in loops, forced reflows in handlers.
- **Expensive animation**: animating `width`/`height`/`top`/`left`, unbounded blur/filter/shadow, effects that visibly drop frames.
- **Missing optimization**: images without dimensions/lazy loading, unoptimized assets, render-blocking third parties.
- **`will-change` overuse**: applied broadly or left on at rest. It is a targeted hint, not a baseline.
- **Bundle**: unused dependencies, full-library imports, duplicate polyfills.
- **Render**: unnecessary re-renders, missing memoization on hot paths, work repeated per scroll/resize.

Measure LCP, CLS, long tasks (>50 ms), transferred bytes, cache behaviour on cold and warm loads; interaction cost for each main interaction.

Score: 0 = severe · 1 = major · 2 = partial · 3 = good · 4 = excellent.

## 3. Theming

Check for:

- **Hard-coded colours** not using design tokens.
- **Broken dark mode**: missing variants, poor contrast in the dark theme.
- **Inconsistent tokens**: wrong token for the job, mixing token types, raw values beside tokens.
- **Theme switching**: values that do not update on change; `prefers-color-scheme` ignored; flash of wrong theme.

Score: 0 = no theming · 1 = minimal tokens · 2 = partial · 3 = good · 4 = excellent.

## 4. Responsive design

Check for:

- **Fixed widths** that break on narrow viewports.
- **Touch targets**: WCAG 2.2 SC 2.5.8 needs at least **24×24 CSS px** unless an exception applies (spacing, equivalent control, inline text, user-agent styling, essential size). Spacing passes when a 24 px circle centred on the target overlaps no other target. 44×44 is the ergonomic guideline, not the AA floor.
- **Broken touch interaction**: custom sliders, drag surfaces and scrollable strips whose gesture fails under touch, swallows page scroll, loses the drag to it, or stays stuck after interruption. Code signals: mouse-only handlers, no `touch-action` on a pointer-event surface, drag state nothing clears on cancel, lost pointer capture. Exercise the gesture when the browser tool can synthesise touch; otherwise state that a rendered viewport proves layout, not the gesture.
- **Horizontal scroll** on narrow viewports.
- **Text scaling** at 200% zoom and increased base font size.
- **Missing breakpoints** for mobile/tablet.

RTL (only on pages declaring `dir=rtl` on `<html>`/`<body>`). Each item is a signal to verify the render, not a defect by itself:

- Physical directional properties where logical equivalents are expected. A direction-scoped override is correct only if it also clears the conflicting base property.
- `left:`/`right:` on positioned elements instead of `inset-inline-*`. `left:50%; transform:translateX(-50%)` is direction-agnostic centring and works in both directions.
- Directional icons pointing the wrong way. An RTL-only page may ship correctly drawn assets without a flip; verify the rendering.

Score: 0 = desktop-only · 1 = major issues · 2 = partial · 3 = good · 4 = excellent. On RTL-declared pages, subtract 1 for pervasive rendered failures.

## 5. Implementation integrity (critical)

Look for repeated implementation shortcuts, design-system drift, misleading or decorative content, and structure interchangeable with an unrelated product. Keep deterministic findings separate from visual judgement and name false positives.

Desktop apps (Electron, NW.js, CEF, WebView2): launch with a local DevTools port on 127.0.0.1 only, seed state, keep the window on screen, then scan. Tauri on macOS/Linux exposes no CDP: scan the source and say the rendered check did not run.

Deterministic scanners are optional candidate sources for web audits. Verify each
hit in context and report confirmed false positives; scanner output is never a
finding by itself. They do not apply to iOS, Android or adaptive source audits;
use `native-rubric.md` and the platform references instead.

Score: 0 = systemic drift · 1 = major repeated failures · 2 = several verified issues · 3 = minor isolated · 4 = coherent and intentional.

---

## Implementation integrity verdict

Answer **pass/fail**: does the implementation express a coherent, product-specific system? Cite verified evidence and detector findings.

## How the rubric reaches the report

Each dimension maps to one `kind` in `audit.json`, so the filter in the report
sorts by what the reader is actually fixing:

| Dimension | `kind` |
|---|---|
| Accessibility | `accessibility` |
| Performance | `performance` |
| Theming | `theming` |
| Responsive design | `responsive` |
| Implementation integrity | `integrity` |

`usability` and `visual` are the two extra kinds: they cover what the rubric
cannot score — dead ends, lost state, and things that are merely wrong-looking.
Score the five dimensions; file findings under whichever kind describes the fix.

Every finding carries `verified`:

- `source` — confirmed by reading the code path, with `file:line` in evidence.
- `reproduced` — confirmed by following the steps, with a screenshot or
  measurement in evidence.
- `unverified` — neither. Allowed only at P2/P3, and the report should say what
  would settle it.

The validator enforces the rule: a P0/P1 with no `file:line` and no (steps +
existing artefact) is an error, not a warning.

## Scoring discipline

- Score the dimension you measured, not the one you suspect. Two pages audited
  out of forty is not a 4/4 for the whole product; add a line to
  `audit.not_tested` and score what you saw.
- A dimension with no data scores low, not average. "No trace was run" is a
  performance finding about the audit, and the report must name it.
- Do not average a P0 and four P3s into a 3/4. The table shows the score; the
  fix-first list shows the truth.

## Native projects

This rubric is web-only. For `ios`, `android` or `adaptive`, use
`references/native-rubric.md` and score against `references/ios.md` and/or
`references/android.md`. The dimensions are different: accessibility, performance,
appearance/theming, platform conformance and adaptivity. Chrome MCP, Lighthouse,
axe CLI and other browser scanners do not apply to a native source audit.