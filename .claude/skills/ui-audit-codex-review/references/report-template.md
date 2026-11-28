# Report specification

The report is generated, not written by hand:

```bash
node .claude/skills/ui-audit-codex-review/scripts/render-report.mjs audits/<slug>
```

It writes `report.html` (self-contained, `assets/report.css` and `assets/report.js`
inlined, screenshots referenced relatively) and `report.md`. It refuses to run
while `validate-findings.mjs` reports errors.

So this file is the content contract: section by section, what the reader gets,
and which `audit.json` field feeds it. If a section is thin, the fix is better
data — not more markup.

## Header

Title, target, URL(s), repo and commit, date, auditor, standard, themes,
viewports, tools.

Fed by: `audit.title`, `audit.target`, `audit.urls`, `audit.repo`,
`audit.commit`, `audit.date`, `audit.auditor`, `audit.standard`,
`audit.themes`, `audit.viewports`, `audit.tools`. `audit.lede` is optional
one-paragraph framing.

## 1. Implementation integrity verdict

**Pass / Fail**, in the first screenful, then the argument and the dated evidence.
This is the answer to "is this a product or a pile of shortcuts?".

Fed by: `integrity.verdict`, `integrity.summary`, `integrity.evidence[]`.

## 2. Audit health score

Hero figure `N/20`, band, then the five-row table with a 0–4 meter per dimension
and its key finding.

Fed by: `scores.<dimension>.score`, `scores.<dimension>.key_finding`.

| Band | Score |
|---|---|
| Excellent | 18–20 (minor polish) |
| Good | 14–17 (address weak dimensions) |
| Acceptable | 10–13 (significant work needed) |
| Poor | 6–9 (major overhaul) |
| Critical | 0–5 (fundamental issues) |

## 3. Executive summary

Four severity tiles (P0–P3), one generated sentence of what they mean, and a
pointer to the fix-first list. The sentence about Codex is generated from the
verdicts; it is never hand-written.

Fed by: `findings[].severity`, `pages`, `patterns`, `codex.findings[].verdict`.

## 4. Fix these first

Severity table (count + meaning) then, in order, at most five findings: chip,
id, what happens, page and affects.

Fed by: `findings[]`, ranked P0 → P3 then by id.

## 5. Patterns that repeat

Systemic problems with counts and affected pages. This is the section that saves
the most work: one rule fixes nine pages.

Fed by: `patterns[].title`, `.detail`, `.count`, `.pages[]`.

## 6. Worth keeping

Positive findings. Required, and not decoration: it tells the team what not to
break while fixing the rest.

Fed by: `positives[]`.

## 7. Performance

One meter list per metric (LCP, CLS, long tasks, bytes, main interaction), sorted
worst first, with the Core Web Vitals threshold as a hairline. Then one table with
every row — the table is the chart's accessible twin, not an appendix.

Fed by: `performance.method`, `performance.rows[]`.

Missing values render as `—`. They must never render as `0`: a zero reads as a
perfect score.

## 8. Every page, both themes, both sizes

Per page: title and route, the screenshot grid, page notes, and the page's
findings as links.

Fed by: `pages[].title`, `.route`, `.notes[]`, `.screenshots[]`.

## 9. All findings

Filterable list: search, severity, kind, found-by, theme, viewport, plus reset and
expand-all. Each row opens to page, affects, what happens, steps, fix, evidence,
verification and finder.

Fed by: `findings[]`. This is why findings are data and not prose.

## 10. Claude vs Codex

A thin segmented bar of the four verdicts with a legend, a one-sentence summary,
then every Codex finding with its verdict and the finding it maps to. Rejected
entries carry the reason.

Fed by: `codex.ran`, `.transport`, `.version`, `.review_path`,
`codex.findings[].verdict`, `.claude_id`, `.reason`.

When `codex.ran` is false the section states in one line that this is a
single-reviewer audit. It never implies independence that did not happen.

## 11. Method and coverage

In scope, out of scope, and **not tested** — the last one always reads as gaps in
the evidence, never as passes. Then the tools and the measurement method.

Fed by: `audit.scope_in`, `scope_out`, `not_tested`, `tools`, `method`.

## 12. Recommended actions

Ordered next steps, each with a severity, a command when one exists and a
one-line detail.

Fed by: `recommended_actions[].priority`, `.command`, `.detail`.

## Styling

`theme.json` in the audit directory restyles the report with the site's own
tokens. The shape and a worked example are in `SKILL.md`; the mapping is
`page`, `surface`, `surface2`, `ink`, `ink2`, `muted`, `border`, `baseline`,
`accent` (series 1), `track`, `fonts`, `radius`, `brand`, and an optional raw
`css` escape hatch. Token values containing `;`, `{`, `}`, `<`, `>` or a newline
are rejected and reported; the raw `css` string is appended verbatim and must be
trusted.

Data marks come from `viz.light` / `viz.dark` (four slots). The defaults are
validated against both surfaces and for colour-vision deficiency. If you replace
them, validate the replacement: a report that fails contrast while accusing the
product of failing contrast is not worth shipping.

The report must itself pass what it audits: visible focus, one `h1`, labelled
controls, AA contrast in both themes, no colour-only meaning, and a print
stylesheet. The theme toggle persists across reloads and respects the OS setting
on first view.

## Honesty rules for the prose

- A number with no method is not evidence. State the throttle, the cache state
  and whether it came from a trace or Lighthouse.
- Do not soften a P0 into a P1 because the fix is large.
- Do not pad. Five P3s that nobody will fix make the five P0s harder to find.
- Every acceptance in the report should survive the question "how would I
  re-check this in five minutes?".
