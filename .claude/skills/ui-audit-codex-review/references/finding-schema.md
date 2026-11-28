# Data contract

One file holds the whole audit: `audits/<slug>/audit.json`. Subagents write
fragments under `findings/`; the coordinator merges them into `audit.json`, and
the report is generated from that file. Nothing in the report is written by hand
except the prose fields in `audit.json`.

Read this before Phase 2 and again before Phase 5.

## Top level

```jsonc
{
  "audit":   { /* identity, scope, coverage */ },
  "scores":  { /* five dimensions, 0–4 */ },
  "integrity": { /* pass/fail verdict */ },
  "pages":   [ /* one entry per page, with screenshots */ ],
  "performance": { /* method + one row per page and load */ },
  "patterns": [ /* systemic findings */ ],
  "positives": [ /* what works — required */ ],
  "findings": [ /* canonical finding list */ ],
  "codex":   { /* the blind review's output and its verdicts */ },
  "recommended_actions": [ /* ordered, mapped to commands */ ]
}
```

### `audit`

```jsonc
"audit": {
  "slug": "acme-20261126",              // must match the directory name
  "title": "Acme admin console",
  "target": "Acme admin console",       // the user's phrasing
  "platform": "web",                    // web | ios | android | adaptive
  "urls": ["https://app.acme.test"],    // web only; empty for native
  "repo": "/home/me/acme",
  "commit": "abc1234",                  // or null if not a git checkout
  "date": "2026-11-26",                 // ISO, local date
  "auditor": "Claude Opus 5.5 + Codex (independent)",
  "standard": "WCAG 2.2 AA",
  "themes": ["day", "night"],
  "viewports": ["1440x900", "390x844"],
  "tools": "Chrome DevTools MCP (traces), axe-core 4.10, Lighthouse 12.2, Codex 0.4",
  "scope_in": ["All routes under /settings", "…"],
  "scope_out": ["Checkout (requires a live payment provider)", "…"],
  "not_tested": ["Real screen readers", "Physical phones", "Safari/Firefox", "Signed-in areas"],
  "method": "Optional free text: throttle, trace settings, theme-switch mechanism used."
}
```

`not_tested` must be non-empty. For native audits this should name simulator/device,
VoiceOver/TalkBack, profiler, orientation, windowing and foldable checks that were
not run. An empty coverage list is a claim of total coverage, which no source-only
audit earns.

### `scores`

Five keys, fixed spelling, each `{ "score": 0–4, "key_finding": "one line" }`:

Web dimensions are `accessibility`, `performance`, `theming`, `responsive`,
`integrity`. Native dimensions are `accessibility`, `performance`, `theming`,
`conformance`, `adaptivity`.

The total, the band and any ranking are computed — never write them by hand.

### `integrity`

```jsonc
"integrity": {
  "verdict": "pass",                    // "pass" | "fail"
  "summary": "One paragraph: does this read as this product's own system?",
  "evidence": ["src/ui/Button.tsx:1-90 duplicates three other button implementations"]
}
```

### `pages`

```jsonc
"pages": [{
  "route": "/settings",
  "title": "Settings",
  "notes": ["Saving requires a reload to refresh the sidebar count"],
  "screenshots": [{
    "path": "evidence/settings/default-day-1440.png",  // relative to the audit dir
    "theme": "day",                                    // "day" | "night"
    "viewport": "1440x900",                            // "1440x900" | "390x844"
    "state": "default"                                 // free text: save-focus, menu-open, error
  }]
}]
```

Every screenshot path must exist on disk; validation fails otherwise. Name files
`<state>-<theme>-<viewport>.png` as in `browser-mcp.md` so the grid sorts itself.

### `performance`

```jsonc
"performance": {
  "method": "Chrome MCP traces, 4× CPU, cache disabled for cold / kept for warm",
  "rows": [{
    "page": "/settings",
    "load": "cold",        // "cold" | "warm"
    "lcp_ms": 2100,
    "cls": 0.08,
    "long_tasks": 4,
    "bytes_kb": 412,
    "cached": false,
    "interaction_ms": 90,   // optional: cost of the page's main interaction
    "notes": "LCP element is the avatar (unoptimized 1.2 MB PNG)"
  }]
}
```

Numbers come from a measurement you actually ran. If a metric was not measured,
omit the key — do not write `0`, which reads as a perfect score. Charts use the
Core Web Vitals thresholds as reference lines: LCP 2500 ms, CLS 0.1, INP 200 ms.

### `findings`

```jsonc
{
  "id": "CL-07",                          // CL-<n>, unique, assigned at merge
  "page": "/settings",                    // must match a pages[].route (or "global")
  "severity": "P1",                       // P0 | P1 | P2 | P3
  "legacy_severity": "high",              // optional: critical|high|medium|low
  "kind": "accessibility",                // see enum below
  "affects": { "theme": "night", "viewport": "390x844" },   // or "both" for either
  "what": "One or two sentences: what happens, in user terms.",
  "steps": ["Open /settings", "Tab to Save", "Press Enter"],
  "fix": "What to change, concretely. No essays.",
  "guideline": "rule:ios-layout-edge-swipe-back", // optional; required for native guideline findings
  "evidence": "evidence/settings/night-390-focus.png; src/components/SaveButton.tsx:88",
  "found_by": "both",                     // claude | codex | both
  "verified": "reproduced"                // source | reproduced | unverified
}
```

- **`kind`** — web: `usability` · `accessibility` · `visual` · `performance` ·
  `theming` · `responsive` · `integrity`. Native adds `conformance` and
  `adaptivity`; `usability` and `visual` still apply.
- **`affects.theme`** — `day`/`night` for web, `light`/`dark` for native, or `both`.
- **`affects.viewport`** — web: `1440x900` · `390x844` · `both`. Native: `phone` ·
  `tablet` · `phone-landscape` · `tablet-landscape` · `both`.
- **`evidence`** — one or more refs separated by `;`. Each ref is a path
  (screenshot, axe JSON, trace) or a source location ending in `:line` (or
  `:start-end`).
- **`verified`** — how *we* confirmed it. `source` = read the code path
  (`file:line` present). `reproduced` = followed the steps and saw it (a
  screenshot or measurement is present). `unverified` = neither.
- **`steps`** — required for `reproduced`; empty array is fine for `source`.
- **`guideline`** — a platform rule id (`rule:ios-…`, `rule:android-…`) or a
  standard (e.g. `WCAG 1.4.3`). Native conformance and adaptivity findings should
  name the rule they violate so the recommendation is traceable.

**Evidence rule, enforced by validation:** every P0 or P1 needs `verified` set to
`source` or `reproduced`, and matching evidence — a `:line` source ref, or steps
plus a screenshot/measurement file that exists. Anything else is either demoted
to P2 with the reason in `what`, or dropped.

Flagship example (do not pad the tail):

```jsonc
{
  "id": "CL-03",
  "page": "/settings",
  "severity": "P1",
  "kind": "accessibility",
  "affects": { "theme": "night", "viewport": "390x844" },
  "what": "The focus ring disappears after saving, so keyboard users lose their place.",
  "steps": ["Tab to Save", "Press Enter", "Focus jumps to <body> and nothing is outlined"],
  "fix": "Return focus to the triggering control in the save handler's success path.",
  "evidence": "evidence/settings/save-focus-night-390.png; src/components/SaveButton.tsx:88",
  "found_by": "claude",
  "verified": "reproduced"
}
```

### `codex`

```jsonc
"codex": {
  "ran": true,
  "status": "complete",              // none | running | complete | failed
  "error": null,                      // set when status is failed
  "transport": "codex-cli",           // codex-cli | orca-worker | none
  "version": "codex-cli 0.4.1",
  "review_path": "codex/review.md",   // verbatim output
  "dispatch_id": null,                 // set while an Orca worker is pending
  "findings": [{
    "id": "CODEX-3",                  // as Codex wrote it
    "page": "/settings",
    "severity": "high",               // its own scale, kept verbatim
    "kind": "accessibility",
    "what": "Short restatement, from its text",
    "verdict": "both",                // both | claude-only | codex-only | rejected
    "claude_id": "CL-03",             // required for both / claude-only
    "reason": null                    // required for rejected, and for codex-only if demoted
  }]
}
```

The list must be complete: every finding in `findings` with `found_by` of `codex`
or `both` needs a Codex entry pointing at it, and every Codex entry with a
`both`/`claude-only` verdict needs a real `claude_id`. Validation fails on an
orphan in either direction. `claude-only` means Codex was shown the same page and
the same code and did not find it; `codex-only` means Codex was right and we
missed it — that is a finding about our audit, and it belongs in the report.

If `ran` is false, `transport` is `none` and `findings` is empty, and the report
says so in one line.

The one exception is a **pending Orca worker**: `ran` is false,
`transport` is `orca-worker`, and `dispatch_id` names the worker. That is a
legitimate mid-audit state — the launcher writes it when it starts the worker and
clears it when `--complete <dispatch_id>` collects the transcript. Validation
warns while it is pending, and the report must not be delivered in that state.

### `recommended_actions`

```jsonc
"recommended_actions": [{
  "priority": "P0",
  "command": "/ecc:code-review",       // a real command available to the user, or "" for prose
  "detail": "Fix CL-01, CL-04: the dialog trap and the dead shortcut."
}]
```

Order P0 → P3. Keep five or fewer. Empty is allowed only when there are no
findings.

## Subagent fragments

Each browser or technical subagent writes one fragment and stops:

```jsonc
{ "group": "auth-pages", "findings": [ /* full finding objects, id "TBD" */ ], "notes": ["…"] }
```

Use `"id": "TBD"` — the coordinator assigns `CL-<n>` at merge, in page order, so
ids stay stable between runs. Save fragments to
`findings/<group>.json` and let the coordinator merge; never let two subagents
write the same file.
