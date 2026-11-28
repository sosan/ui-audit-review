# Browser evidence recipe

Concrete steps for turning the Chrome DevTools MCP into the evidence the report
needs. Read this at the start of Phase 2.

## Tool names

The server prefix depends on how the MCP was installed
(`mcp__chrome-devtools__*`, `mcp__plugin_ecc_chrome-devtools__*`, …). Match on
the **suffix** and ignore the prefix. The tools this skill relies on:

| Suffix | Use |
|---|---|
| `new_page`, `navigate_page`, `close_page`, `list_pages`, `select_page` | navigation, one tab per page group |
| `resize_page` | viewport 1440×900 / 390×844 |
| `emulate` | colour scheme (day/night), reduced motion, CPU/network throttling, touch |
| `take_screenshot` | evidence, full page and element |
| `take_snapshot` | the accessibility tree — names, roles, states; cheaper than a screenshot for a11y work |
| `click`, `hover`, `fill`, `fill_form`, `type_text`, `press_key`, `drag`, `upload_file`, `handle_dialog`, `wait_for` | interactions |
| `evaluate_script` | axe injection, focus checks, computed styles, measurements |
| `get_css_styles` | the resolved tokens behind a colour or font |
| `list_console_messages`, `get_console_message` | runtime errors while exercising a page |
| `list_network_requests`, `get_network_request` | bytes, cache headers, third parties |
| `performance_start_trace`, `performance_stop_trace`, `performance_analyze_insight` | LCP, CLS, long tasks, INP |
| `lighthouse_audit` | fallback and cross-check for the trace numbers |

If the tools are absent, say so in one line, fall back to `npx lighthouse` +
`npx @axe-core/cli`, and record in `audit.tools` which path ran. Never present a
Lighthouse number as a trace number.

## One page, both themes, both viewports

```text
resize_page   { width: 1440, height: 900 }
emulate       { colorScheme: "light" }          # "day"
take_screenshot { path: evidence/<page>/default-day-1440.png, fullPage: true }
emulate       { colorScheme: "dark" }           # "night"
take_screenshot { path: evidence/<page>/default-night-1440.png, fullPage: true }
resize_page   { width: 390, height: 844 }
…  default-day-390.png, default-night-390.png
```

Screenshot names are `<state>-<theme>-<viewport>.png`, so the report grid sorts
and the eye finds a state without opening anything. Use `fullPage: true` for the
whole page and a viewport-only capture for a focus or hover state.

`emulate` changes the *media query*, not the app's own theme toggle. If the
product stores its theme in a class, a cookie or localStorage, set that state
too — via `evaluate_script` before reload, or by clicking its control — and say
in `audit.method` which one you used. A day screenshot taken under
`prefers-color-scheme: dark` on an app that ignores the media query proves
nothing.

## axe

```text
evaluate_script
```

```js
async () => {
  if (!window.axe) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/axe-core@4/axe.min.js';
      s.onload = resolve;
      s.onerror = () => reject(new Error('axe-core failed to load'));
      document.head.appendChild(s);
    });
  }
  const result = await window.axe.run(document, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
    }
  });
  return {
    violations: result.violations.map(v => ({
      id: v.id, impact: v.impact, help: v.help,
      nodes: v.nodes.slice(0, 8).map(n =>
        ({ target: n.target, html: n.html.slice(0, 200), failure: n.failureSummary }))
    })),
    passes: result.passes.length,
    incomplete: result.incomplete.map(v => v.id)
  };
}
```

Run it once per theme at 1440 and once at 390 — the DOM changes with the
viewport, and a hamburger menu that only exists on mobile is where the missing
label lives. Write the raw JSON to `evidence/<page>/axe-<theme>-<viewport>.json`.
`incomplete` and `needs-review` results are leads, not findings: check them by
hand.

axe covers roughly a third of WCAG. It cannot tell you that a focus ring is
invisible, that the tab order jumps backwards, or that a name exists but is
wrong. The checks below are why the audit is not just "run axe".

## Keyboard and focus (no axe equivalent)

```js
// what is focused, and does it have a visible ring?
() => {
  const el = document.activeElement;
  if (!el || el === document.body) return { focused: 'BODY — nothing focused' };
  const s = getComputedStyle(el);
  const ring = s.outlineStyle !== 'none' ? `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}` : 'none';
  const shadow = s.boxShadow === 'none' ? 'none' : s.boxShadow;
  return {
    focused: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}`,
    name: el.getAttribute('aria-label') || el.textContent.trim().slice(0, 60),
    outline: ring, boxShadow: shadow,
    rect: el.getBoundingClientRect().toJSON()
  };
}
```

The pattern that finds most P1s: press `Tab` through the page, `press_key` the
action, then re-read `document.activeElement`. If it is `BODY` after a save, a
dialog close or a route change, the focus was lost — that is the finding, and the
screenshot of the state after the action is the evidence.

Also worth a pass, each one a `press_key` + snapshot:

- `Escape` on every dialog and menu.
- `Enter` and `Space` on a custom control — one of them usually does nothing.
- The first `Tab` after load: is there a skip link, and does it work?
- `Tab` past the last control: does focus leave the page or loop in a trap?
- With a menu open, `ArrowDown`/`ArrowUp`/`Home`/`End` — do they move inside it?

Zoom: `resize_page` is not zoom. Emulate 200% with
`evaluate_script` setting `document.documentElement.style.zoom = '2'` **or** a
390-wide viewport at 2× device scale, and say which one you used — `zoom` is not
a faithful 200% reflow test, and a report that claims WCAG 1.4.4 without naming
the method is overclaiming.

## Touch

A rendered 390-wide viewport proves **layout**, not gesture. To test a gesture
you need synthesised touch: `emulate` with a mobile/touch profile, then `drag` /
`click` on the control and watch whether the page scrolls instead, or whether the
element stays stuck mid-drag after an interrupted gesture. State in the report
what produced the evidence: emulated viewport, synthesised touch, which engine,
or physical device. Anything else is untested, and belongs in `not_tested`.

## Performance

Per page, twice — cold (cache disabled) and warm:

```text
performance_start_trace { reload: true, autoStop: true }   # cold
performance_stop_trace
performance_analyze_insight
```

Then read bytes and caching from the network layer:

```text
list_network_requests { pageSize: 200 }
get_network_request  { requestId: "<the document>" }        # cache-control, etag, content-length
```

Record: `lcp_ms`, `cls`, `long_tasks` (>50 ms), `bytes_kb`, `cached`. For the
main interaction (open the menu, submit the form, switch a tab), start a trace,
do the action, stop it, and record `interaction_ms` — INP-shaped, from the trace's
event timing, not a stopwatch in your head.

Throttling: 4× CPU when the server exposes it via `emulate`; otherwise say the
numbers are unthrottled. A 40 ms LCP on a local dev server is not a finding about
the product, and the report must not imply it is.

## Console

`list_console_messages` after exercising each page. A page that logs a hydration
error, a 404 for a font, or a React key warning is a finding of its own — often
the cheapest P2 in the whole audit.

## Screenshot hygiene

- Full page for layout, viewport-only for a state that would otherwise be lost in
  a 9000px image.
- Element screenshots for a specific broken control (`take_screenshot` with an
  element uid from `take_snapshot`) — a full-page PNG shrunk into a report column
  proves nothing.
- No screenshot of a page behind sign-in with real customer data. Redact, or
  capture the empty state and say so.
- Compress before shipping the report: PNG for UI, and keep each file under
  ~400 KB where you can. A 40 MB `audits/` folder does not get looked at.
