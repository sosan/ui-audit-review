#!/usr/bin/env node
/**
 * render-report.mjs — turn audits/<slug>/audit.json into report.html and
 * report.md.
 *
 * Usage:
 *   node render-report.mjs audits/<slug> [--out report.html] [--theme theme.json]
 *
 * It refuses to render while validate-findings.mjs reports errors: a report
 * that ships unverified P0/P1s is worse than no report.
 *
 * Everything is generated from the data. The only hand-written prose is what
 * lives in audit.json (summaries, pattern descriptions, positives).
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadAudit,
  validate,
  dimensionsFor,
  isNativeAudit,
  DIMENSION_LABELS,
  bandFor,
  totalScore,
  severityCounts,
  SEVERITIES,
  KINDS,
  VERDICTS,
} from './validate-findings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS = join(HERE, '..', 'assets');

/* ---- text helpers ------------------------------------------------------- */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

const numFmt = new Intl.NumberFormat('en-US');

function fmtInt(value) {
  return typeof value === 'number' && Number.isFinite(value) ? numFmt.format(Math.round(value)) : '—';
}

function fmtMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value >= 1000) {
    const seconds = value / 1000;
    return `${seconds.toFixed(seconds >= 10 ? 0 : 1)} s`;
  }
  return `${Math.round(value)} ms`;
}

function fmtBytes(kb) {
  if (typeof kb !== 'number' || !Number.isFinite(kb)) return '—';
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
}

function fmtCls(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : '—';
}

function fmtValue(value, kind) {
  if (kind === 'ms') return fmtMs(value);
  if (kind === 'cls') return fmtCls(value);
  if (kind === 'kb') return fmtBytes(value);
  return fmtInt(value);
}

function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm || `${singular}s`}`;
}

function severityChip(severity) {
  return `<span class="chip sev-${esc(severity)}">${esc(severity)}</span>`;
}

const SEVERITY_MEANING = {
  P0: 'Blocks a task — fix immediately',
  P1: 'Major difficulty or a WCAG AA failure — fix before release',
  P2: 'Minor annoyance, a workaround exists',
  P3: 'Polish — only if there is time',
};

const VERDICT_LABEL = {
  both: 'Both found it',
  'claude-only': 'Claude only',
  'codex-only': 'Codex only',
  rejected: 'Rejected',
};

/* ---- theme -------------------------------------------------------------- */

const THEME_KEYS = {
  page: 'page',
  surface: 'surface',
  surface2: 'surface-2',
  ink: 'ink',
  ink2: 'ink-2',
  muted: 'muted',
  border: 'border',
  baseline: 'baseline',
  accent: 'series-1',
  track: 'track',
};

/* Values arrive from theme.json, which may be copied from a site or a teammate.
 * A token value is a single declaration value: it never legitimately contains a
 * brace, a semicolon, an angle bracket or a newline. Rejecting those keeps a
 * stray `</style>` or `}` from closing the block and rewriting the report.
 * `theme.css` is the deliberate raw escape hatch and is trusted as-is.
 */
const UNSAFE_CSS_VALUE = /[;{}<>\\\r\n]/;

function themeCss(theme) {
  if (!theme) return '';
  const blocks = [];
  const lightVars = [];
  const darkVars = [];

  const push = (target, key, value) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    if (UNSAFE_CSS_VALUE.test(trimmed)) {
      console.warn(`theme.json: ignored unsafe value for --${key} (${trimmed.slice(0, 40)})`);
      return;
    }
    target.push(`--${key}: ${trimmed};`);
  };

  for (const [jsonKey, cssVar] of Object.entries(THEME_KEYS)) {
    if (theme.light && theme.light[jsonKey]) push(lightVars, cssVar, theme.light[jsonKey]);
    if (theme.dark && theme.dark[jsonKey]) push(darkVars, cssVar, theme.dark[jsonKey]);
  }
  if (theme.fonts && theme.fonts.sans) push(lightVars, 'sans', theme.fonts.sans);
  if (theme.fonts && theme.fonts.mono) push(lightVars, 'mono', theme.fonts.mono);
  if (theme.radius) push(lightVars, 'radius', theme.radius);

  if (theme.viz && Array.isArray(theme.viz.light)) {
    theme.viz.light.slice(0, 4).forEach((hex, i) => push(lightVars, `series-${i + 1}`, hex));
  }
  if (theme.viz && Array.isArray(theme.viz.dark)) {
    theme.viz.dark.slice(0, 4).forEach((hex, i) => push(darkVars, `series-${i + 1}`, hex));
  }

  if (lightVars.length) blocks.push(`:root{\n  ${lightVars.join('\n  ')}\n}`);
  if (darkVars.length) {
    blocks.push(`@media (prefers-color-scheme: dark){\n  :root:where(:not([data-theme="light"])){\n    ${darkVars.join('\n    ')}\n  }\n}`);
    blocks.push(`:root[data-theme="dark"]{\n  ${darkVars.join('\n  ')}\n}`);
  }
  if (typeof theme.css === 'string' && theme.css.trim()) blocks.push(theme.css);
  return blocks.join('\n');
}

/* ---- charts ------------------------------------------------------------- */

const METRICS = [
  { key: 'lcp_ms', label: 'Largest Contentful Paint', short: 'LCP', kind: 'ms', threshold: 2500, thresholdText: '2.5 s — the Core Web Vitals "good" limit' },
  { key: 'cls', label: 'Cumulative Layout Shift', short: 'CLS', kind: 'cls', threshold: 0.1, thresholdText: '0.1 — the Core Web Vitals "good" limit' },
  { key: 'long_tasks', label: 'Long tasks over 50 ms', short: 'Long tasks', kind: 'count', threshold: null },
  { key: 'bytes_kb', label: 'Transferred bytes', short: 'Bytes', kind: 'kb', threshold: null },
  { key: 'interaction_ms', label: 'Main interaction latency', short: 'Interaction', kind: 'ms', threshold: 200, thresholdText: '200 ms — the INP "good" limit' },
];

function meterBlock(metric, rows) {
  const values = rows
    .map((row) => ({ row, value: row[metric.key] }))
    .filter((entry) => typeof entry.value === 'number' && Number.isFinite(entry.value));

  if (values.length === 0) return '';

  const maxValue = Math.max(
    ...values.map((entry) => entry.value),
    metric.threshold || 0,
  ) || 1;
  const scaleMax = maxValue * 1.08;
  const thresholdPct = metric.threshold ? (metric.threshold / scaleMax) * 100 : null;

  const items = values
    .sort((a, b) => b.value - a.value)
    .map(({ row, value }) => {
      const width = Math.max(1.5, (value / scaleMax) * 100);
      const label = `<b>${esc(row.page)}</b> <small>${esc(row.load)}</small>`;
      const tick = thresholdPct === null
        ? ''
        : `<span class="meter__threshold" style="left:${thresholdPct.toFixed(2)}%"></span>`;
      return `      <li class="meter">
        <span class="meter__label">${label}</span>
        <span class="meter__track" title="${esc(metric.label)}: ${esc(fmtValue(value, metric.kind))} · ${esc(row.page)} (${esc(row.load)})">
          <span class="meter__fill" style="width:${width.toFixed(2)}%"></span>${tick}
        </span>
        <span class="meter__value">${esc(fmtValue(value, metric.kind))}</span>
      </li>`;
    })
    .join('\n');

  const caption = metric.threshold
    ? `<p class="lede" style="font-size:.8125rem;margin:10px 0 0">The hairline marks ${esc(metric.thresholdText)}.</p>`
    : '';

  return `  <div class="meter-block">
    <h3>${esc(metric.label)} <span class="unit">${esc(metric.short)}</span></h3>
    <ul class="meters">
${items}
    </ul>
${caption}
  </div>`;
}

function performanceTable(rows) {
  const has = (key) => rows.some((row) => typeof row[key] === 'number');
  const head = [
    ['Page', ''],
    ['Load', ''],
    has('lcp_ms') && ['LCP', 'num'],
    has('cls') && ['CLS', 'num'],
    has('long_tasks') && ['Long tasks', 'num'],
    has('bytes_kb') && ['Bytes', 'num'],
    ['Cached', ''],
    has('interaction_ms') && ['Interaction', 'num'],
  ].filter(Boolean);

  const body = rows
    .map((row) => {
      const cells = [
        `<td><code>${esc(row.page)}</code></td>`,
        `<td>${esc(row.load)}</td>`,
        has('lcp_ms') && `<td class="num">${esc(fmtMs(row.lcp_ms))}</td>`,
        has('cls') && `<td class="num">${esc(fmtCls(row.cls))}</td>`,
        has('long_tasks') && `<td class="num">${esc(fmtInt(row.long_tasks))}</td>`,
        has('bytes_kb') && `<td class="num">${esc(fmtBytes(row.bytes_kb))}</td>`,
        `<td>${row.cached === true ? 'yes' : row.cached === false ? 'no' : '—'}</td>`,
        has('interaction_ms') && `<td class="num">${esc(fmtMs(row.interaction_ms))}</td>`,
      ].filter(Boolean);
      return `        <tr>${cells.join('')}</tr>`;
    })
    .join('\n');

  return `    <div class="table-wrap" tabindex="0" role="region" aria-label="Performance measurements">
      <table>
        <caption>One row per page and load. Missing cells were not measured.</caption>
        <thead><tr>${head.map(([label, cls]) => `<th${cls ? ` class="${cls}"` : ''} scope="col">${esc(label)}</th>`).join('')}</tr></thead>
        <tbody>
${body}
        </tbody>
      </table>
    </div>`;
}

function scoreMeter(score) {
  const pct = (Math.max(0, Math.min(4, score)) / 4) * 100;
  return `<span class="meter__track" style="width:96px;display:inline-block;vertical-align:middle">
          <span class="meter__fill" style="width:${pct}%"></span>
        </span>`;
}

/* ---- findings ----------------------------------------------------------- */

function findingAffects(finding) {
  const affects = finding.affects || {};
  const theme = affects.theme === 'both' ? 'both themes' : affects.theme === 'day' ? 'Day' : 'Night';
  const viewport = affects.viewport === 'both'
    ? 'both viewports'
    : affects.viewport === '1440x900' ? 'desktop 1440×900' : 'phone 390×844';
  return `${theme} · ${viewport}`;
}

function evidenceList(evidence) {
  const parts = String(evidence || '').split(';').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return '—';
  return parts
    .map((part) => {
      if (/^(evidence|perf|findings|codex)\//.test(part)) {
        return `<a href="${esc(part)}">${esc(part)}</a>`;
      }
      return `<code>${esc(part)}</code>`;
    })
    .join('<br>');
}

function findingRow(finding) {
  const steps = Array.isArray(finding.steps) ? finding.steps.filter(Boolean) : [];
  const search = [
    finding.id,
    finding.page,
    finding.severity,
    finding.kind,
    finding.what,
    finding.fix,
    ...steps,
  ].join(' ');

  const detail = `
        <dt>Page</dt><dd><code>${esc(finding.page)}</code></dd>
        <dt>Affects</dt><dd>${esc(findingAffects(finding))}</dd>
        <dt>What happens</dt><dd>${esc(finding.what)}</dd>
        ${steps.length ? `<dt>Steps</dt><dd><ol>${steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol></dd>` : ''}
        <dt>Fix</dt><dd>${esc(finding.fix)}</dd>
        ${finding.guideline ? `<dt>Guideline</dt><dd><code>${esc(finding.guideline)}</code></dd>` : ''}
        <dt>Evidence</dt><dd>${evidenceList(finding.evidence)}</dd>
        <dt>Verified</dt><dd>${esc(finding.verified)}</dd>
        <dt>Found by</dt><dd>${esc(finding.found_by)}${finding.legacy_severity ? ` <span class="tag">reported as ${esc(finding.legacy_severity)}</span>` : ''}</dd>`;

  return `    <li class="finding" id="${esc(finding.id)}"
        data-severity="${esc(finding.severity)}"
        data-kind="${esc(finding.kind)}"
        data-finder="${esc(finding.found_by)}"
        data-theme="${esc((finding.affects || {}).theme)}"
        data-viewport="${esc((finding.affects || {}).viewport)}"
        data-text="${esc(search.toLowerCase())}">
      <details>
        <summary>
          <span class="finding__id">${esc(finding.id)}</span>
          <span class="finding__sev">${severityChip(finding.severity)}</span>
          <span class="finding__what">
            <strong>${esc(finding.what)}</strong>
            <small>${esc(finding.page)} · ${esc(finding.kind)} · ${esc(findingAffects(finding))}</small>
          </span>
          <span class="finding__meta">
            <span class="tag">${esc(finding.found_by)}</span>
          </span>
        </summary>
        <div class="finding__body">
          <dl>${detail}
          </dl>
        </div>
      </details>
    </li>`;
}

/* ---- comparison --------------------------------------------------------- */

const VERDICT_SERIES = { both: 1, 'claude-only': 2, 'codex-only': 3, rejected: 4 };

function comparisonSection(codex, findings) {
  if (!codex || codex.ran !== true) {
    const failed = codex && codex.status === 'failed';
    return `<div class="callout">
      <strong>${failed ? 'Independent review failed.' : 'No independent review.'}</strong>
      ${failed
        ? `The ${esc(codex.transport || 'Codex')} attempt did not complete: ${esc(codex.error || 'no error recorded')}`
        : 'This report is a single-reviewer audit: nothing here was cross-checked by a second model. Read it as testimony, not as a verified result.'}
    </div>`;
  }

  const entries = Array.isArray(codex.findings) ? codex.findings : [];
  const counts = { both: 0, 'claude-only': 0, 'codex-only': 0, rejected: 0 };
  for (const entry of entries) {
    if (counts[entry.verdict] !== undefined) counts[entry.verdict]++;
  }
  const total = entries.length || 1;

  const bar = VERDICTS
    .filter((verdict) => counts[verdict] > 0)
    .map((verdict) => `<span class="segbar__part" style="width:${((counts[verdict] / total) * 100).toFixed(2)}%;background:var(--series-${VERDICT_SERIES[verdict]})"></span>`)
    .join('');

  const legend = VERDICTS
    .map((verdict) => `<li class="legend__key"><span class="legend__swatch" style="background:var(--series-${VERDICT_SERIES[verdict]})"></span>${esc(VERDICT_LABEL[verdict])} — ${counts[verdict]}</li>`)
    .join('');

  const rows = entries
    .map((entry) => {
      const linked = entry.claude_id
        ? `<a href="#${esc(entry.claude_id)}"><code>${esc(entry.claude_id)}</code></a>`
        : '—';
      const reason = entry.reason ? `<br><small>${esc(entry.reason)}</small>` : '';
      return `        <tr>
          <td><code>${esc(entry.id)}</code></td>
          <td><code>${esc(entry.page || '')}</code></td>
          <td>${esc(entry.severity || '')}</td>
          <td>${esc(entry.what || '')}${reason}</td>
          <td>${esc(VERDICT_LABEL[entry.verdict] || entry.verdict)}</td>
          <td>${linked}</td>
        </tr>`;
    })
    .join('\n');

  const confirmed = counts.both;
  const missedByCodex = counts['claude-only'];
  const missedByUs = counts['codex-only'];

  return `<div class="card">
    <div class="segbar" role="img" aria-label="${esc(
      VERDICTS.map((verdict) => `${VERDICT_LABEL[verdict]}: ${counts[verdict]}`).join(', '),
    )}">${bar}</div>
    <ul class="legend">${legend}</ul>
    <p class="lede">
      Codex reviewed the same pages and the same source without seeing our findings.
      It confirmed <strong>${confirmed}</strong>, missed <strong>${missedByCodex}</strong> of ours,
      raised <strong>${missedByUs}</strong> we had missed, and <strong>${counts.rejected}</strong>
      of its own were rejected after checking.
    </p>
  </div>
  <div class="table-wrap" tabindex="0" role="region" aria-label="Claude and Codex comparison" style="margin-top:20px">
    <table>
      <caption>Every Codex finding, its verdict, and the finding it maps to. Rejected entries carry a reason.</caption>
      <thead><tr>
        <th scope="col">Codex id</th><th scope="col">Page</th><th scope="col">Its severity</th>
        <th scope="col">What it said</th><th scope="col">Verdict</th><th scope="col">Maps to</th>
      </tr></thead>
      <tbody>
${rows}
      </tbody>
    </table>
  </div>
  <p class="lede" style="font-size:.8125rem">
    ${esc(codex.transport === 'orca-worker' ? 'Codex ran as an Orca worker.' : 'Codex ran through its CLI in a read-only sandbox.')}
    ${codex.version ? `Version: ${esc(codex.version)}.` : ''}
    Verbatim output: ${codex.review_path ? `<a href="${esc(codex.review_path)}">${esc(codex.review_path)}</a>` : 'not kept'}.
  </p>`;
}

/* ---- sections ----------------------------------------------------------- */

function masthead(audit, meta) {
  return `  <a class="skip" href="#main">Skip to content</a>
  <header class="masthead">
    <div class="masthead__inner">
      <span class="brand">
        ${esc(meta.brand)}
        <small>UI audit · ${esc(audit.date || '')}</small>
      </span>
      <button class="btn" id="theme-toggle" type="button" aria-pressed="false" aria-label="Switch theme">
        <span aria-hidden="true">◐</span>
        <span id="theme-toggle-label">Theme</span>
      </button>
    </div>
  </header>`;
}

function headerBlock(audit, meta) {
  const urls = Array.isArray(audit.urls) ? audit.urls : [];
  const native = isNativeAudit({ audit });
  const labelAppearance = (value) => ({ day: 'Day', night: 'Night', light: 'Light', dark: 'Dark', both: 'Both' }[value] || value);
  const labelSize = (value) => value.replace('x', '×');
  const metaItems = [
    ['Target', esc(audit.target || '')],
    ...(!native ? [['URL', urls.length ? urls.map((url) => `<a href="${esc(url)}">${esc(url)}</a>`).join('<br>') : '—']] : []),
    ['Source', audit.repo ? `<code>${esc(audit.repo)}</code>${audit.commit ? ` @ <code>${esc(audit.commit)}</code>` : ''}` : '—'],
    ['Platform', esc(audit.platform || 'web')],
    ['Standard', esc(audit.standard || '')],
    [native ? 'Appearance' : 'Themes', (audit.themes || []).map(labelAppearance).join(' · ') || '—'],
    [native ? 'Sizes' : 'Viewports', (audit.viewports || []).map(labelSize).join(' · ') || '—'],
    ['Auditor', esc(audit.auditor || 'Claude')],
    ['Tools', esc(audit.tools || '—')],
  ];
  return `  <section>
    <p class="eyebrow">Read-only audit · ${esc(audit.standard || 'WCAG 2.2 AA')}</p>
    <h1>${esc(audit.title || audit.target || 'UI audit')}</h1>
    ${audit.lede ? `<p class="lede">${esc(audit.lede)}</p>` : ''}
    <dl class="meta" style="margin-top:24px">
      ${metaItems.map(([term, value]) => `<div><dt>${esc(term)}</dt><dd>${value}</dd></div>`).join('\n      ')}
    </dl>
  </section>`;
}

function verdictSection(integrity, native) {
  const pass = integrity.verdict === 'pass';
  const evidence = Array.isArray(integrity.evidence) ? integrity.evidence.filter(Boolean) : [];
  const title = native ? 'Platform conformance' : 'Implementation integrity';
  const question = native
    ? 'Does this read as a native app for its target platform, or as a ported website with platform drift?'
    : 'Does this code express a coherent system of its own, or is it assembled from shortcuts that would fit any product?';
  return `  <section id="verdict">
    <header>
      <p class="eyebrow">01 — start here</p>
      <h2>${title}</h2>
      <p>${question}</p>
    </header>
    <div class="card">
      <p style="margin-top:0"><span class="verdict verdict--${pass ? 'pass' : 'fail'}">
        <span class="verdict__dot" aria-hidden="true"></span>${pass ? 'Pass' : 'Fail'}
      </span></p>
      <p style="max-width:var(--measure);color:var(--ink-2)">${esc(integrity.summary || '')}</p>
      ${evidence.length ? `<h3 style="margin-top:24px">Verified evidence</h3>
      <ul class="checklist checklist--plain">
        ${evidence.map((item) => `<li>${esc(item)}</li>`).join('\n        ')}
      </ul>` : ''}
    </div>
  </section>`;
}

function scoreSection(scores, pages, findings, dimensions, native) {
  const total = dimensions.reduce((sum, dim) => {
    const entry = scores[dim];
    return sum + (entry && typeof entry.score === 'number' ? entry.score : 0);
  }, 0);
  const band = bandFor(total);

  const rows = dimensions.map((dim) => {
    const entry = scores[dim] || {};
    const score = typeof entry.score === 'number' ? entry.score : 0;
    return `        <tr>
          <th scope="row" style="text-transform:none;letter-spacing:0;font-size:.9375rem;color:var(--ink);font-weight:560;white-space:nowrap">${esc(DIMENSION_LABELS[dim])}</th>
          <td class="num">${score}/4</td>
          <td>${scoreMeter(score)}</td>
          <td>${esc(entry.key_finding || '—')}</td>
        </tr>`;
  }).join('\n');

  return `  <section id="score">
    <header>
      <p class="eyebrow">02 — health score</p>
      <h2>Audit health score</h2>
    </header>
    <div class="card" style="display:flex;gap:32px;flex-wrap:wrap;align-items:center;justify-content:space-between">
      <div class="hero">
        <div class="hero__figure">${total}<span>/${dimensions.length * 4}</span></div>
        <div class="hero__band"><strong>${esc(band.label)}</strong><br>${esc(band.note)}</div>
      </div>
      <p class="lede" style="margin:0;max-width:34ch;font-size:.875rem">
        Scored 0–4 per dimension against the rubric. ${plural(findings.length, 'finding')}
        across ${plural(pages.length, 'page')}. A high score with a heavy tail means the
        tail, not the score, is the work.
      </p>
    </div>
    <div class="table-wrap" tabindex="0" role="region" aria-label="Audit health score table" style="margin-top:16px">
      <table>
        <caption>Five dimensions, scored from what is verifiable in the implementation.</caption>
        <thead><tr><th scope="col">Dimension</th><th scope="col" class="num">Score</th><th scope="col">Scale</th><th scope="col">Key finding</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
    </div>
  </section>`;
}

function summarySection(findings, pages, patterns, codex) {
  const counts = severityCounts(findings);
  const tiles = SEVERITIES.map((severity) => `      <div class="tile">
        <div class="tile__label">${esc(severity)}</div>
        <div class="tile__value">${counts[severity]}</div>
        <div class="tile__note">${esc(SEVERITY_MEANING[severity].split(' — ')[0])}</div>
      </div>`).join('\n');

  const blocking = counts.P0 + counts.P1;
  const codexLine = codex && codex.ran === true && Array.isArray(codex.findings)
    ? ` Codex independently confirmed ${codex.findings.filter((entry) => entry.verdict === 'both').length} of them.`
    : ' No second reviewer looked at this build, so treat the list as unconfirmed.';

  return `  <section id="summary">
    <header>
      <p class="eyebrow">03 — executive summary</p>
      <h2>What the numbers say</h2>
    </header>
    <div class="tiles">
${tiles}
    </div>
    <p class="lede">
      ${blocking === 0
        ? `Nothing blocks a task and nothing fails WCAG AA outright. ${plural(counts.P2 + counts.P3, 'issue')} remain.`
        : `${blocking} of ${plural(findings.length, 'finding')} block a task or fail WCAG AA. ` +
          `${plural(patterns.length, 'pattern')} recur across ${plural(pages.length, 'page')}.`}${codexLine}
    </p>
    <div class="callout" style="margin-top:20px">
      <strong>Start with the next section.</strong> It holds the five issues worth fixing
      before anything else, each linked to its full evidence.
    </div>
  </section>`;
}

function fixFirstSection(findings) {
  const ranked = findings
    .slice()
    .sort((a, b) => {
      const order = { P0: 0, P1: 1, P2: 2, P3: 3 };
      return order[a.severity] - order[b.severity] || String(a.id).localeCompare(String(b.id));
    })
    .slice(0, 5);

  const counts = severityCounts(findings);
  const table = `    <div class="table-wrap" tabindex="0" role="region" aria-label="Findings by severity">
      <table>
        <caption>Counts by severity. P3 stays short on purpose.</caption>
        <thead><tr><th scope="col">Severity</th><th scope="col" class="num">Count</th><th scope="col">What it means</th></tr></thead>
        <tbody>
          ${SEVERITIES.map((severity) => `<tr><td>${severityChip(severity)}</td><td class="num">${counts[severity]}</td><td>${esc(SEVERITY_MEANING[severity])}</td></tr>`).join('\n          ')}
        </tbody>
      </table>
    </div>`;

  if (ranked.length === 0) {
    return `  <section id="fix-first">
    <header><p class="eyebrow">04 — priority</p><h2>Severity summary</h2></header>
${table}
    <p class="lede">No findings. Either the product is in unusually good shape, or the audit
    did not reach the surfaces where problems live — check the coverage section.</p>
  </section>`;
  }

  const items = ranked
    .map((finding) => `      <li>
        ${severityChip(finding.severity)}
        <span><a href="#${esc(finding.id)}"><code>${esc(finding.id)}</code></a></span>
        <span>${esc(finding.what)}<br><small style="color:var(--muted)">${esc(finding.page)} · ${esc(findingAffects(finding))}</small></span>
      </li>`)
    .join('\n');

  return `  <section id="fix-first">
    <header>
      <p class="eyebrow">04 — priority</p>
      <h2>Fix these first</h2>
      <p>Five at most. Everything else is in the full list, where it can wait.</p>
    </header>
${table}
    <ol class="fix-first" style="margin-top:28px">
${items}
    </ol>
  </section>`;
}

function patternsSection(patterns) {
  if (!patterns.length) return '';
  const items = patterns
    .map((pattern) => `      <li>
        <strong>${esc(pattern.title)}</strong>${pattern.count ? ` <span class="tag">${esc(String(pattern.count))}×</span>` : ''}<br>
        ${esc(pattern.detail || '')}
        ${Array.isArray(pattern.pages) && pattern.pages.length ? `<br><small style="color:var(--muted)">${pattern.pages.map((page) => `<code>${esc(page)}</code>`).join(' · ')}</small>` : ''}
      </li>`)
    .join('\n');
  return `  <section id="patterns">
    <header>
      <p class="eyebrow">05 — systemic</p>
      <h2>Patterns that repeat</h2>
      <p>One broken control is a bug. The same broken control on nine pages is a missing
      rule, and fixing it once is cheaper than nine times.</p>
    </header>
    <ul class="checklist checklist--plain" style="gap:20px">
${items}
    </ul>
  </section>`;
}

function positivesSection(positives) {
  if (!positives.length) return '';
  return `  <section id="positives">
    <header>
      <p class="eyebrow">06 — what works</p>
      <h2>Worth keeping</h2>
      <p>The audit is not a list of complaints. These are the choices to protect while
      fixing the rest — and to copy into the parts that are not there yet.</p>
    </header>
    <ul class="checklist">
      ${positives.map((item) => `<li>${esc(item)}</li>`).join('\n      ')}
    </ul>
  </section>`;
}

function performanceSection(performance, pages, native) {
  const rows = Array.isArray(performance.rows) ? performance.rows : [];
  if (native) {
    return `  <section id="performance">
    <header><p class="eyebrow">07 — performance</p><h2>Native performance</h2></header>
    <div class="callout"><strong>Source-level assessment.</strong> Web Vitals and Lighthouse do not apply to a native app. Record profiler traces, startup measurements, frame data or memory evidence in the findings when available.</div>
    ${performance.method ? `<p class="lede">${esc(performance.method)}</p>` : ''}
  </section>`;
  }
  if (rows.length === 0) {
    return `  <section id="performance">
    <header><p class="eyebrow">07 — performance</p><h2>Performance</h2></header>
    <div class="callout"><strong>Not measured.</strong> No traces or Lighthouse runs were
    recorded for this build. The score for this dimension comes from the code, not from a
    number, and the report should not imply otherwise.</div>
  </section>`;
  }

  const blocks = METRICS.map((metric) => meterBlock(metric, rows)).filter(Boolean).join('\n');
  const notes = rows
    .filter((row) => row.notes)
    .map((row) => `<li><code>${esc(row.page)}</code> ${esc(row.load)}: ${esc(row.notes)}</li>`)
    .join('\n        ');

  return `  <section id="performance">
    <header>
      <p class="eyebrow">07 — performance</p>
      <h2>Loading and interaction cost</h2>
      <p>${esc(performance.method || 'Method not recorded.')}</p>
    </header>
    <div class="grid grid--2">
${blocks}
    </div>
    <h3 style="margin-top:36px">Every measurement</h3>
${performanceTable(rows)}
    ${notes ? `<h3 style="margin-top:28px">Notes</h3>
    <ul class="checklist checklist--plain">
        ${notes}
    </ul>` : ''}
    <p class="lede" style="font-size:.8125rem;margin-top:20px">
      ${pages.length} page(s) measured. Cold loads ran with the cache disabled; warm loads reused it.
      Numbers are only comparable within this run — a different machine or throttle moves them.
    </p>
  </section>`;
}

function pagesSection(pages, findings, native) {
  const blocks = pages
    .map((page) => {
      const shots = (page.screenshots || []).map((shot) => {
        const appearance = { day: 'Day', night: 'Night', light: 'Light', dark: 'Dark' }[shot.theme] || shot.theme;
        const caption = `${appearance} · ${String(shot.viewport).replace('x', '×')}${shot.state ? ` · ${shot.state}` : ''}`;
        const alt = `${page.title || page.route} — ${caption}`;
        return `        <figure>
          <img src="${esc(shot.path)}" alt="${esc(alt)}" loading="lazy" decoding="async">
          <figcaption><b>${esc(appearance)}</b> · ${esc(String(shot.viewport).replace('x', '×'))}${shot.state ? ` · ${esc(shot.state)}` : ''}</figcaption>
        </figure>`;
      }).join('\n');

      const pageFindings = findings.filter((finding) => finding.page === page.route);
      const findingList = pageFindings.length
        ? `<ul class="checklist checklist--plain" style="margin-top:18px">
          ${pageFindings.map((finding) => `<li>${severityChip(finding.severity)} <a href="#${esc(finding.id)}"><code>${esc(finding.id)}</code></a> ${esc(finding.what)}</li>`).join('\n          ')}
        </ul>`
        : '<p class="lede" style="font-size:.875rem">No findings on this page.</p>';

      const notes = Array.isArray(page.notes) && page.notes.length
        ? `<ul class="checklist checklist--plain" style="margin-top:14px">
          ${page.notes.map((note) => `<li>${esc(note)}</li>`).join('\n          ')}
        </ul>`
        : '';

      return `    <div class="page-block">
      <div class="page-block__head">
        <h3>${esc(page.title || page.route)}</h3>
        <code>${esc(page.route)}</code>
        ${pageFindings.length ? `<span class="tag">${plural(pageFindings.length, 'finding')}</span>` : ''}
      </div>
      <div class="shots">
${shots || '        <p class="lede">No screenshots captured.</p>'}
      </div>
      ${notes}
      ${findingList}
    </div>`;
    })
    .join('\n');

  return `  <section id="pages">
    <header>
      <p class="eyebrow">08 — ${native ? 'screen by screen' : 'page by page'}</p>
      <h2>${native ? 'Every screen in scope' : 'Every page, both themes, both sizes'}</h2>
      <p>${native
        ? 'Simulator or device captures are optional for a source audit. Behavior that looks right and works wrong is documented in the findings.'
        : 'Screenshots are the state as captured. A control that looks right and behaves wrong is documented in the findings, not here.'}</p>
    </header>
${blocks}
  </section>`;
}

function findingsSection(findings) {
  if (findings.length === 0) return '';
  const kinds = [...new Set(findings.map((finding) => finding.kind))]
    .filter((kind) => KINDS.includes(kind))
    .sort();
  const finders = [...new Set(findings.map((finding) => finding.found_by))].sort();
  const themes = [...new Set(findings.map((finding) => (finding.affects || {}).theme).filter(Boolean))].sort();
  const viewports = [...new Set(findings.map((finding) => (finding.affects || {}).viewport).filter(Boolean))].sort();

  const option = (value, label) => `<option value="${esc(value)}">${esc(label)}</option>`;
  const pretty = (value) => ({
    day: 'Day', night: 'Night', light: 'Light', dark: 'Dark', both: 'Both',
  }[value] || String(value).replace('x', '×'));

  return `  <section id="findings">
    <header>
      <p class="eyebrow">09 — everything</p>
      <h2>All findings</h2>
      <p>Filter by anything. Each row opens to steps, fix and evidence.</p>
    </header>
    <div class="filters">
      <div class="field field--grow">
        <label for="f-q">Search</label>
        <input id="f-q" type="search" placeholder="id, page, what happens…" autocomplete="off">
      </div>
      <div class="field">
        <label for="f-sev">Severity</label>
        <select id="f-sev">
          <option value="">All</option>
          ${SEVERITIES.map((severity) => option(severity, severity)).join('\n          ')}
        </select>
      </div>
      <div class="field">
        <label for="f-kind">Kind</label>
        <select id="f-kind">
          <option value="">All</option>
          ${kinds.map((kind) => option(kind, kind)).join('\n          ')}
        </select>
      </div>
      <div class="field">
        <label for="f-finder">Found by</label>
        <select id="f-finder">
          <option value="">All</option>
          ${finders.map((finder) => option(finder, finder)).join('\n          ')}
        </select>
      </div>
      <div class="field">
        <label for="f-theme">Appearance</label>
        <select id="f-theme">
          <option value="">All</option>
          ${themes.map((theme) => option(theme, pretty(theme))).join('')}
        </select>
      </div>
      <div class="field">
        <label for="f-vp">Size</label>
        <select id="f-vp">
          <option value="">All</option>
          ${viewports.map((viewport) => option(viewport, pretty(viewport))).join('')}
      </div>
      <div class="filters__count" id="filter-count" role="status" aria-live="polite">${plural(findings.length, 'finding')}</div>
      <button class="btn" id="filter-reset" type="button">Reset</button>
      <button class="btn" id="filter-expand" type="button" aria-pressed="false">Expand all</button>
    </div>
    <ul class="findings">
${findings.map(findingRow).join('\n')}
    </ul>
    <p class="no-results" id="filter-empty" hidden>No finding matches those filters.</p>
  </section>`;
}

function methodSection(audit) {
  const list = (items, cls) => (Array.isArray(items) && items.length
    ? `<ul class="checklist ${cls}">${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`
    : '<p class="lede" style="font-size:.875rem">—</p>');

  return `  <section id="method">
    <header>
      <p class="eyebrow">11 — method</p>
      <h2>How this was done, and what it does not cover</h2>
    </header>
    <div class="grid grid--2">
      <div class="card">
        <h3>In scope</h3>
        ${list(audit.scope_in, 'checklist--plain')}
      </div>
      <div class="card">
        <h3>Out of scope</h3>
        ${list(audit.scope_out, 'checklist--plain')}
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <h3>Not tested</h3>
      <p class="lede" style="font-size:.875rem;margin-top:6px">
        Everything here is a gap in the evidence, not a pass. Nothing in this report
        should be read as proof that these work.
      </p>
      ${list(audit.not_tested, 'checklist--plain')}
    </div>
    ${audit.method ? `<p class="lede" style="font-size:.8125rem;margin-top:16px">${esc(audit.method)}</p>` : ''}
  </section>`;
}

function actionsSection(actions) {
  if (!Array.isArray(actions) || actions.length === 0) return '';
  const items = actions
    .map((action) => `      <li>
        ${action.priority ? severityChip(action.priority) : ''}
        ${action.command ? `<code>${esc(action.command)}</code>` : ''}
        <span>${esc(action.detail || '')}</span>
      </li>`)
    .join('\n');
  return `  <section id="actions">
    <header>
      <p class="eyebrow">12 — next</p>
      <h2>Recommended actions</h2>
      <p>In priority order. Run them one at a time, all at once, or in any order that
      suits the release.</p>
    </header>
    <ul class="fix-first">
${items}
    </ul>
  </section>`;
}

/* ---- page --------------------------------------------------------------- */

function renderHtml({ audit, theme, css, js }) {
  const meta = { brand: (theme && theme.brand) || audit.title || audit.target || 'UI audit' };
  const findings = audit.findings || [];
  const pages = audit.pages || [];
  const patterns = audit.patterns || [];
  const native = isNativeAudit({ audit });
  const dimensions = dimensionsFor({ audit });

  const body = [
    headerBlock(audit, meta),
    verdictSection(audit.integrity || {}, native),
    scoreSection(audit.scores || {}, pages, findings, dimensions, native),
    summarySection(findings, pages, patterns, audit.codex),
    fixFirstSection(findings),
    patternsSection(patterns),
    positivesSection(audit.positives || []),
    performanceSection(audit.performance || {}, pages, native),
    pagesSection(pages, findings, native),
    findingsSection(findings),
    `  <section id="comparison">
    <header>
      <p class="eyebrow">10 — independent review</p>
      <h2>Claude vs Codex</h2>
      <p>Two reviewers, the same ${native ? 'screens' : 'pages'} and the same source, no shared notes.</p>
    </header>
${comparisonSection(audit.codex || {}, findings)}
  </section>`,
    methodSection(audit),
    actionsSection(audit.recommended_actions || []),
  ].filter(Boolean).join('\n\n');

  const title = `${audit.title || audit.target || 'UI audit'} — audit`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="Read-only UI audit: ${esc(audit.target || '')}">
<meta name="color-scheme" content="light dark">
<style>
${css}
${themeCss(theme)}
</style>
</head>
<body>
${masthead(audit, meta)}
<main id="main">
${body}
</main>
<footer>
  <p>Generated ${esc(audit.date || '')} from <code>audit.json</code> by
  <code>render-report.mjs</code>. This audit changed no code: every fix here is a
  recommendation, not an applied patch.</p>
</footer>
<script>
${js}
</script>
</body>
</html>
`;
}

/* ---- markdown ----------------------------------------------------------- */

function renderMarkdown({ audit }) {
  const findings = audit.findings || [];
  const pages = audit.pages || [];
  const counts = severityCounts(findings);
  const { total } = totalScore(audit);
  const band = bandFor(total);
  const native = isNativeAudit({ audit });
  const dimensions = dimensionsFor({ audit });
  const out = [];

  out.push(`# ${audit.title || audit.target || 'UI audit'} — audit`);
  out.push('');
  out.push(`- **Target**: ${audit.target || '—'}`);
  if (!native) out.push(`- **URL**: ${(audit.urls || []).join(', ') || '—'}`);
  out.push(`- **Source**: \`${audit.repo || '—'}\`${audit.commit ? ` @ \`${audit.commit}\`` : ''}`);
  out.push(`- **Platform**: ${audit.platform || 'web'}`);
  out.push(`- **Date**: ${audit.date || '—'}`);
  out.push(`- **Standard**: ${audit.standard || '—'}`);
  out.push(`- **Auditor**: ${audit.auditor || '—'}`);
  out.push(`- **Tools**: ${audit.tools || '—'}`);
  out.push('');

  const integrity = audit.integrity || {};
  out.push(`## ${native ? 'Platform conformance' : 'Implementation integrity'} — ${integrity.verdict === 'pass' ? 'PASS' : 'FAIL'}`);
  out.push('');
  out.push(integrity.summary || '');
  if (Array.isArray(integrity.evidence) && integrity.evidence.length) {
    out.push('');
    for (const item of integrity.evidence) out.push(`- ${item}`);
  }
  out.push('');

  out.push('## Audit health score');
  out.push('');
  out.push(`**${total}/20 — ${band.label}** (${band.note})`);
  out.push('');
  out.push('| Dimension | Score | Key finding |');
  out.push('|---|---|---|');
  for (const dim of dimensions) {
    const entry = (audit.scores || {})[dim] || {};
    out.push(`| ${DIMENSION_LABELS[dim]} | ${entry.score ?? '—'}/4 | ${entry.key_finding || '—'} |`);
  }
  out.push('');

  out.push('## Executive summary');
  out.push('');
  out.push(`- Findings: P0 ${counts.P0} · P1 ${counts.P1} · P2 ${counts.P2} · P3 ${counts.P3}`);
  out.push(`- ${native ? 'Screens' : 'Pages'}: ${pages.length} · Patterns: ${(audit.patterns || []).length}`);
  if (audit.codex && audit.codex.ran === true) {
    const confirmed = (audit.codex.findings || []).filter((entry) => entry.verdict === 'both').length;
    out.push(`- Codex independently confirmed ${confirmed} finding(s)`);
  } else {
    out.push('- No independent review ran: this is a single-reviewer audit');
  }
  out.push('');

  out.push('## Severity summary');
  out.push('');
  out.push('| Severity | Count | Meaning |');
  out.push('|---|---|---|');
  for (const severity of SEVERITIES) {
    out.push(`| ${severity} | ${counts[severity]} | ${SEVERITY_MEANING[severity]} |`);
  }
  out.push('');

  const ranked = findings
    .slice()
    .sort((a, b) => ({ P0: 0, P1: 1, P2: 2, P3: 3 })[a.severity] - ({ P0: 0, P1: 1, P2: 2, P3: 3 })[b.severity])
    .slice(0, 5);
  if (ranked.length) {
    out.push('### Fix these first');
    out.push('');
    ranked.forEach((finding, i) => {
      out.push(`${i + 1}. **${finding.id}** (${finding.severity}) — ${finding.what}`);
    });
    out.push('');
  }

  if ((audit.patterns || []).length) {
    out.push('## Patterns');
    out.push('');
    for (const pattern of audit.patterns) {
      out.push(`- **${pattern.title}**${pattern.count ? ` (${pattern.count}×)` : ''} — ${pattern.detail || ''}`);
    }
    out.push('');
  }

  if ((audit.positives || []).length) {
    out.push('## Worth keeping');
    out.push('');
    for (const item of audit.positives) out.push(`- ${item}`);
    out.push('');
  }

  const perfRows = (audit.performance || {}).rows || [];
  out.push(native ? '## Native performance' : '## Performance');
  out.push('');
  out.push(native
    ? '_Source-level assessment; browser Web Vitals do not apply._'
    : ((audit.performance || {}).method ? `_${audit.performance.method}_` : '_Method not recorded._'));
  out.push('');
  if (native) {
    out.push('Record profiler traces, startup measurements, frame data and memory evidence as findings when available.');
  } else if (perfRows.length) {
    out.push('| Page | Load | LCP | CLS | Long tasks | Bytes | Cached | Interaction |');
    out.push('|---|---|---|---|---|---|---|---|');
    for (const row of perfRows) {
      out.push(`| \`${row.page}\` | ${row.load} | ${fmtMs(row.lcp_ms)} | ${fmtCls(row.cls)} | ${fmtInt(row.long_tasks)} | ${fmtBytes(row.bytes_kb)} | ${row.cached === true ? 'yes' : row.cached === false ? 'no' : '—'} | ${fmtMs(row.interaction_ms)} |`);
    }
  } else {
    out.push('Not measured for this build.');
  }
  out.push('');

  out.push('## Pages');
  out.push('');
  for (const page of pages) {
    out.push(`### ${page.title || page.route} — \`${page.route}\``);
    out.push('');
    for (const shot of page.screenshots || []) {
      out.push(`![${page.title || page.route} — ${shot.theme} ${shot.viewport} ${shot.state || ''}](${shot.path})`);
    }
    if (page.notes && page.notes.length) {
      out.push('');
      for (const note of page.notes) out.push(`- ${note}`);
    }
    out.push('');
  }

  out.push('## All findings');
  out.push('');
  for (const finding of findings) {
    out.push(`### ${finding.id} — ${finding.severity} — ${finding.what}`);
    out.push('');
    out.push(`- **Page**: \`${finding.page}\``);
    out.push(`- **Kind**: ${finding.kind}`);
    out.push(`- **Affects**: ${findingAffects(finding)}`);
    if (finding.steps && finding.steps.length) {
      out.push('- **Steps**:');
      finding.steps.forEach((step) => out.push(`  1. ${step}`));
    }
    out.push(`- **Fix**: ${finding.fix}`);
    out.push(`- **Evidence**: ${finding.evidence}`);
    out.push(`- **Verified**: ${finding.verified}`);
    out.push(`- **Found by**: ${finding.found_by}`);
    out.push('');
  }

  out.push('## Claude vs Codex');
  out.push('');
  const codex = audit.codex || {};
  if (codex.ran === true) {
    out.push(`Transport: ${codex.transport}${codex.version ? ` (${codex.version})` : ''}. Verbatim output: \`${codex.review_path || '—'}\`.`);
    out.push('');
    out.push('| Codex id | Page | Severity | What | Verdict | Maps to |');
    out.push('|---|---|---|---|---|---|');
    for (const entry of codex.findings || []) {
      out.push(`| ${entry.id} | \`${entry.page || ''}\` | ${entry.severity || ''} | ${entry.what || ''}${entry.reason ? ` — _${entry.reason}_` : ''} | ${VERDICT_LABEL[entry.verdict] || entry.verdict} | ${entry.claude_id || '—'} |`);
    }
  } else {
    out.push('No independent review ran. Nothing here was cross-checked by a second model.');
  }
  out.push('');

  out.push('## Method and coverage');
  out.push('');
  if ((audit.scope_in || []).length) {
    out.push('**In scope**:');
    for (const item of audit.scope_in) out.push(`- ${item}`);
    out.push('');
  }
  if ((audit.scope_out || []).length) {
    out.push('**Out of scope**:');
    for (const item of audit.scope_out) out.push(`- ${item}`);
    out.push('');
  }
  out.push('**Not tested**:');
  for (const item of audit.not_tested || []) out.push(`- ${item}`);
  out.push('');

  if ((audit.recommended_actions || []).length) {
    out.push('## Recommended actions');
    out.push('');
    for (const action of audit.recommended_actions) {
      out.push(`- **${action.priority}**${action.command ? ` \`${action.command}\`` : ''} — ${action.detail || ''}`);
    }
    out.push('');
  }

  return `${out.join('\n')}\n`;
}

/* ---- main --------------------------------------------------------------- */

function main() {
  const args = process.argv.slice(2);
  const positional = args.filter((arg) => !arg.startsWith('--'));
  const dir = positional[0];
  const flag = (name) => {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? null : args[index + 1];
  };

  if (!dir) {
    console.error('Usage: node render-report.mjs audits/<slug> [--out report.html] [--theme theme.json]');
    process.exit(2);
  }

  let audit;
  try {
    audit = loadAudit(dir);
  } catch (error) {
    console.error(`Cannot read audit.json: ${error.message}`);
    process.exit(2);
  }

  const result = validate(audit, dir);
  if (result.errors.length) {
    console.error('Refusing to render — the audit does not satisfy its own evidence rules:\n');
    for (const message of result.errors) console.error(`  ERROR  ${message}`);
    if (result.warnings.length) {
      console.error('');
      for (const message of result.warnings) console.error(`  WARN   ${message}`);
    }
    console.error('\nFix the errors (or correct the data) and run again.');
    process.exit(1);
  }
  for (const message of result.warnings) console.error(`WARN    ${message}`);

  const themePath = flag('theme') || join(dir, 'theme.json');
  let theme = null;
  if (existsSync(themePath)) {
    try {
      theme = JSON.parse(readFileSync(themePath, 'utf8'));
    } catch (error) {
      console.error(`Cannot read theme ${themePath}: ${error.message}`);
      process.exit(2);
    }
  }

  const css = readFileSync(join(ASSETS, 'report.css'), 'utf8');
  const js = readFileSync(join(ASSETS, 'report.js'), 'utf8');
  const merged = { ...(audit.audit || {}), ...flatten(audit) };

  const html = renderHtml({ audit: merged, theme, css, js });
  const markdown = renderMarkdown({ audit: merged });

  const outName = flag('out') || 'report.html';
  const outPath = resolve(dir, outName);
  writeFileSync(outPath, html, 'utf8');

  const mdPath = outPath.replace(/\.html?$/, '') + '.md';
  writeFileSync(mdPath, markdown, 'utf8');

  console.log(`Wrote ${outPath}`);
  console.log(`Wrote ${mdPath}`);
  console.log(`${result.counts.P0 + result.counts.P1} major, ${result.counts.P2 + result.counts.P3} minor, score ${result.total.total}/20`);
}

/** The renderer wants one flat view: audit.* for identity, plus the sections. */
function flatten(audit) {
  return {
    scores: audit.scores,
    integrity: audit.integrity,
    pages: audit.pages,
    performance: audit.performance,
    patterns: audit.patterns,
    positives: audit.positives,
    findings: audit.findings,
    codex: audit.codex,
    recommended_actions: audit.recommended_actions,
  };
}

main();
