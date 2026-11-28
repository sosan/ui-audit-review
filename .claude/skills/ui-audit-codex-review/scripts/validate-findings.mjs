#!/usr/bin/env node
/**
 * validate-findings.mjs — check audits/<slug>/audit.json against the data
 * contract before anything is published.
 *
 * Usage:
 *   node validate-findings.mjs audits/<slug> [--quiet]
 *
 * Exit 1 when there are errors. Warnings never block a report; they are the
 * list of things a careful reader would otherwise catch for you.
 *
 * The point of this script is the evidence rule: a P0 or P1 with no source
 * reference and no reproducible steps plus an existing artefact is a claim, not
 * a finding, and the report refuses to render it.
 */

import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIMENSIONS = ['accessibility', 'performance', 'theming', 'responsive', 'integrity'];
export const NATIVE_DIMENSIONS = ['accessibility', 'performance', 'theming', 'conformance', 'adaptivity'];
export const DIMENSION_LABELS = {
  accessibility: 'Accessibility',
  performance: 'Performance',
  theming: 'Theming',
  responsive: 'Responsive design',
  integrity: 'Implementation integrity',
  conformance: 'Platform conformance',
  adaptivity: 'Adaptivity',
};

export function dimensionsFor(audit) {
  return audit?.audit?.platform && audit.audit.platform !== 'web'
    ? NATIVE_DIMENSIONS
    : DIMENSIONS;
}
export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
export const KINDS = [
  'usability', 'accessibility', 'visual', 'performance', 'theming', 'responsive',
  'integrity', 'conformance', 'adaptivity',
];
export const THEMES = ['day', 'night', 'light', 'dark', 'both'];
export const WEB_VIEWPORTS = ['1440x900', '390x844', 'both'];
export const NATIVE_VIEWPORTS = ['phone', 'tablet', 'both', 'phone-landscape', 'tablet-landscape'];
export const PLATFORMS = ['web', 'ios', 'android', 'adaptive'];

export function isNativeAudit(audit) {
  return Boolean(audit?.audit?.platform && audit.audit.platform !== 'web');
}
export const FOUND_BY = ['claude', 'codex', 'both'];
export const VERIFIED = ['source', 'reproduced', 'unverified'];
export const VERDICTS = ['both', 'claude-only', 'codex-only', 'rejected'];
export const LEGACY_SEVERITY = ['critical', 'high', 'medium', 'low'];

export const BANDS = [
  { min: 18, label: 'Excellent', note: 'minor polish' },
  { min: 14, label: 'Good', note: 'address weak dimensions' },
  { min: 10, label: 'Acceptable', note: 'significant work needed' },
  { min: 6, label: 'Poor', note: 'major overhaul' },
  { min: 0, label: 'Critical', note: 'fundamental issues' },
];

export function bandFor(score) {
  return BANDS.find((b) => score >= b.min) || BANDS[BANDS.length - 1];
}

export function totalScore(audit) {
  const scores = audit.scores || {};
  const dimensions = dimensionsFor(audit);
  let total = 0;
  let counted = 0;
  for (const dim of dimensions) {
    const value = scores[dim] && scores[dim].score;
    if (typeof value === 'number' && Number.isFinite(value)) {
      total += value;
      counted++;
    }
  }
  return { total, counted, max: counted === dimensions.length ? 20 : counted * 4 };
}

export function severityCounts(findings) {
  const counts = { P0: 0, P1: 0, P2: 0, P3: 0 };
  for (const finding of findings || []) {
    if (counts[finding.severity] !== undefined) counts[finding.severity]++;
  }
  return counts;
}

/* ---- loading ------------------------------------------------------------ */

export function loadAudit(dir) {
  const file = join(dir, 'audit.json');
  if (!existsSync(file)) {
    throw new Error(`No audit.json in ${dir}`);
  }
  let text = readFileSync(file, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return JSON.parse(text);
}

/* ---- helpers ------------------------------------------------------------ */

const SOURCE_REF = /[\w.@/\\-]*\.\w+(?::\d+(?:-\d+)?)\b/;
const LOCAL_PATH = /(?:^|[;\s])((?:evidence|perf|findings|codex)\/[^\s;]+)/g;
const ABSENT = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

function isLocalPath(ref) {
  return /^(evidence|perf|findings|codex)\//.test(ref);
}

function resolveLocal(dir, ref) {
  return isAbsolute(ref) ? ref : resolve(dir, ref);
}

function sourceRefs(text) {
  return String(text).split(';').map((s) => s.trim()).filter((s) => SOURCE_REF.test(s) && !isLocalPath(s));
}

function localRefs(text) {
  const out = [];
  let match;
  LOCAL_PATH.lastIndex = 0;
  while ((match = LOCAL_PATH.exec(String(text))) !== null) out.push(match[1].trim());
  return out;
}

/* ---- the validator ------------------------------------------------------ */

export function validate(audit, dir) {
  const errors = [];
  const warnings = [];
  const err = (msg) => errors.push(msg);
  const warn = (msg) => warnings.push(msg);

  const a = audit.audit || {};
  const native = isNativeAudit(audit);
  const dimensions = dimensionsFor(audit);
  const viewportValues = native ? NATIVE_VIEWPORTS : WEB_VIEWPORTS;

  if (!PLATFORMS.includes(a.platform || 'web')) {
    err(`audit.platform must be web|ios|android|adaptive (got ${a.platform}).`);
  }

  /* identity & scope */
  if (ABSENT(a.slug)) err('audit.slug is required (it must match the directory name).');
  else if (existsSync(dir) && resolve(dir).split(/[\\/]/).pop() !== a.slug) {
    warn(`audit.slug "${a.slug}" does not match the directory "${resolve(dir).split(/[\\/]/).pop()}".`);
  }
  if (ABSENT(a.target)) err('audit.target is required (the user\'s phrasing of what was audited).');
  if (ABSENT(a.date)) err('audit.date is required (ISO date).');
  if (ABSENT(a.standard)) warn('audit.standard is empty; state the compliance target (default "WCAG 2.2 AA").');
  if (ABSENT(a.repo)) err('audit.repo is required: findings need somewhere to point.');
  if (!native && (!Array.isArray(a.urls) || a.urls.length === 0)) warn('audit.urls is empty.');
  if (native && Array.isArray(a.urls) && a.urls.length > 0) {
    warn('audit.urls is set on a native audit; native source audits have no URL.');
  }
  if (!Array.isArray(a.not_tested) || a.not_tested.length === 0) {
    err('audit.not_tested is empty. A browser-only audit always has untested ground' +
        ' (screen readers, other engines, signed-in areas). Name it.');
  }
  if (ABSENT(a.tools)) warn('audit.tools is empty; the report cannot say what produced the evidence.');

  /* scores */
  const scores = audit.scores || {};
  for (const dim of dimensions) {
    const entry = scores[dim];
    if (!entry) {
      err(`scores.${dim} is missing.`);
      continue;
    }
    if (!Number.isInteger(entry.score) || entry.score < 0 || entry.score > 4) {
      err(`scores.${dim}.score must be an integer 0–4 (got ${JSON.stringify(entry.score)}).`);
    }
    if (ABSENT(entry.key_finding)) warn(`scores.${dim}.key_finding is empty.`);
  }

  /* integrity */
  const integrity = audit.integrity || {};
  if (integrity.verdict !== 'pass' && integrity.verdict !== 'fail') {
    err('integrity.verdict must be "pass" or "fail".');
  }
  if (ABSENT(integrity.summary)) err('integrity.summary is required: the verdict needs an argument.');

  /* pages */
  const pages = Array.isArray(audit.pages) ? audit.pages : [];
  if (pages.length === 0) err('pages[] is empty: an audit with no pages has no findings.');
  const routes = new Set();
  pages.forEach((page, i) => {
    if (ABSENT(page.route)) err(`pages[${i}].route is required.`);
    else if (routes.has(page.route)) warn(`pages[${i}].route "${page.route}" is listed twice.`);
    if (!ABSENT(page.route)) routes.add(page.route);

    const shots = Array.isArray(page.screenshots) ? page.screenshots : [];
    if (shots.length === 0) warn(`pages[${i}] (${page.route || 'unnamed'}) has no screenshots${native ? ' (optional for source-only native audits)' : ''}.`);
    shots.forEach((shot, j) => {
      const where = `pages[${i}].screenshots[${j}]`;
      if (ABSENT(shot.path)) return err(`${where}.path is required.`);
      if (!THEMES.includes(shot.theme)) err(`${where}.theme must be day|night|light|dark (got ${shot.theme}).`);
      if (!viewportValues.includes(shot.viewport)) {
        err(`${where}.viewport must be one of ${viewportValues.join('|')} (got ${shot.viewport}).`);
      }
      const file = resolveLocal(dir, shot.path);
      if (!existsSync(file)) {
        err(`${where}: screenshot not found at ${shot.path}.`);
      } else if (statSync(file).size < 1024) {
        warn(`${where}: ${shot.path} is under 1 KB — probably a blank capture.`);
      }
    });
  });

  /* performance */
  const perf = audit.performance || {};
  const perfRows = Array.isArray(perf.rows) ? perf.rows : [];
  if (perfRows.length === 0) {
    warn('performance.rows is empty: the report will say performance was not measured.');
  }
  perfRows.forEach((row, i) => {
    const where = `performance.rows[${i}]`;
    if (!['cold', 'warm'].includes(row.load)) err(`${where}.load must be cold|warm (got ${row.load}).`);
    if (ABSENT(row.page)) err(`${where}.page is required.`);
    else if (!routes.has(row.page)) warn(`${where}.page "${row.page}" is not in pages[].`);
    for (const key of ['lcp_ms', 'cls', 'long_tasks', 'bytes_kb', 'interaction_ms']) {
      const value = row[key];
      if (value === undefined || value === null) continue;
      if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
        err(`${where}.${key} must be a non-negative number (got ${JSON.stringify(value)}).`);
      }
    }
    if (row.lcp_ms === 0) {
      warn(`${where}: LCP is 0, which usually means the page did not render — did the trace run?`);
    }
  });
  if (ABSENT(perf.method) && perfRows.length > 0) {
    warn('performance.method is empty; state throttle, cache state and trace source.');
  }

  /* findings */
  const findings = Array.isArray(audit.findings) ? audit.findings : [];
  const seenIds = new Set();
  findings.forEach((f, i) => {
    const where = `findings[${i}]${f && f.id ? ` (${f.id})` : ''}`;

    if (ABSENT(f.id)) err(`${where}: id is required.`);
    else if (seenIds.has(f.id)) err(`${where}: duplicate id.`);
    else seenIds.add(f.id);
    if (!ABSENT(f.id) && !/^CL-\d{2,}$/.test(f.id)) {
      warn(`${where}: id should look like CL-07 (assigned at merge).`);
    }

    if (ABSENT(f.page)) err(`${where}: page is required (a route, or "global").`);
    else if (f.page !== 'global' && !routes.has(f.page)) {
      warn(`${where}: page "${f.page}" is not in pages[].`);
    }

    if (!SEVERITIES.includes(f.severity)) err(`${where}: severity must be P0–P3.`);
    if (!KINDS.includes(f.kind)) err(`${where}: kind must be one of ${KINDS.join(', ')}.`);
    if (f.legacy_severity && !LEGACY_SEVERITY.includes(f.legacy_severity)) {
      warn(`${where}: legacy_severity should be critical|high|medium|low.`);
    }

    const affects = f.affects || {};
    if (!THEMES.includes(affects.theme)) {
      err(`${where}: affects.theme must be day|night|light|dark|both.`);
    }
    if (!viewportValues.includes(affects.viewport)) {
      err(`${where}: affects.viewport must be one of ${viewportValues.join('|')}.`);
    }

    if (ABSENT(f.what)) err(`${where}: what is required — say what happens, not what is wrong.`);
    if (ABSENT(f.fix)) err(`${where}: fix is required. A finding without a fix is a complaint.`);
    if (ABSENT(f.evidence)) err(`${where}: evidence is required.`);

    if (!FOUND_BY.includes(f.found_by)) err(`${where}: found_by must be claude|codex|both.`);
    if (!VERIFIED.includes(f.verified)) err(`${where}: verified must be source|reproduced|unverified.`);
    if (native && (f.kind === 'conformance' || f.kind === 'adaptivity') && ABSENT(f.guideline)) {
      err(`${where}: native ${f.kind} findings require guideline (rule:ios-… or rule:android-…).`);
    }

    const steps = Array.isArray(f.steps) ? f.steps : [];
    if (f.verified === 'reproduced' && steps.length === 0) {
      err(`${where}: verified "reproduced" but steps[] is empty.`);
    }

    /* the evidence rule */
    if (f.severity === 'P0' || f.severity === 'P1') {
      const text = String(f.evidence || '');
      const hasSource = sourceRefs(text).length > 0;
      const refs = localRefs(text);
      const hasArtefact = refs.some((ref) => existsSync(resolveLocal(dir, ref)));
      const hasSteps = steps.length > 0;

      if (!hasSource && !(hasArtefact && hasSteps)) {
        err(`${where}: ${f.severity} needs a source reference (file:line) or reproducible steps ` +
            'plus an artefact that exists. Demote it to P2 or verify it.');
      }
      if (f.verified === 'unverified') {
        err(`${where}: ${f.severity} cannot be "unverified". Either confirm it or demote it.`);
      }
      if (steps.length === 0 && !hasSource) {
        warn(`${where}: no steps and no source reference — hard for anyone to re-check.`);
      }
    }

    /* referenced artefacts should exist */
    for (const ref of localRefs(String(f.evidence || ''))) {
      if (!existsSync(resolveLocal(dir, ref))) warn(`${where}: evidence file missing: ${ref}.`);
    }

    /* source references should resolve inside the repo */
    if (!ABSENT(a.repo) && existsSync(a.repo)) {
      const base = a.repo;
      for (const ref of sourceRefs(String(f.evidence || ''))) {
        const rel = ref.replace(/:\d+(-\d+)?$/, '').trim();
        if (!rel || /^[A-Za-z]:\\/.test(rel)) continue;
        if (!existsSync(resolve(base, rel))) {
          warn(`${where}: source reference "${rel}" was not found under audit.repo.`);
        }
      }
    }
  });

  /* codex */
  const codex = audit.codex || {};
  const codexFindings = Array.isArray(codex.findings) ? codex.findings : [];
  if (codex.status === 'failed') {
    err(`Codex review failed via ${codex.transport || 'unknown'}: ${codex.error || 'no error recorded'}`);
  } else if (codex.status === 'running') {
    err(`Codex review is still running via ${codex.transport || 'unknown'}; complete it before presenting the report.`);
  } else if (codex.ran === true) {
    if (!['codex-cli', 'orca-worker'].includes(codex.transport)) {
      err('codex.transport must be codex-cli|orca-worker when codex.ran is true.');
    }
    if (ABSENT(codex.review_path)) warn('codex.review_path is empty; keep the verbatim output next to the report.');
    else if (!existsSync(resolveLocal(dir, codex.review_path))) {
      err(`codex.review_path not found: ${codex.review_path}.`);
    }
    if (codexFindings.length === 0) warn('codex.ran is true but codex.findings is empty.');

    /* A verdict makes a claim about found_by, and found_by must agree:
     * both        -> the finding is shared
     * claude-only -> Codex saw the page and missed it
     * codex-only  -> we missed it and Codex caught it
     * rejected    -> no finding at all
     */
    const EXPECTED_FOUND_BY = { both: 'both', 'claude-only': 'claude', 'codex-only': 'codex' };
    const byId = new Map(findings.filter((f) => f && f.id).map((f) => [f.id, f]));
    const mapped = new Map();

    codexFindings.forEach((cf, i) => {
      const where = `codex.findings[${i}]${cf && cf.id ? ` (${cf.id})` : ''}`;
      if (!VERDICTS.includes(cf.verdict)) {
        err(`${where}: verdict must be ${VERDICTS.join('|')}.`);
        return;
      }
      if (cf.verdict === 'rejected') {
        if (ABSENT(cf.reason)) {
          err(`${where}: a rejected finding needs a reason. Rejection is a claim too.`);
        }
        return;
      }
      if (ABSENT(cf.claude_id)) {
        err(`${where}: verdict "${cf.verdict}" needs claude_id.`);
        return;
      }
      const finding = byId.get(cf.claude_id);
      if (!finding) {
        err(`${where}: claude_id "${cf.claude_id}" matches no finding.`);
        return;
      }
      const expected = EXPECTED_FOUND_BY[cf.verdict];
      if (finding.found_by !== expected) {
        err(`${where}: verdict "${cf.verdict}" means found_by "${expected}", ` +
            `but ${cf.claude_id} says found_by "${finding.found_by}".`);
      }
      if (cf.verdict === 'codex-only' && ABSENT(cf.reason)) {
        warn(`${where}: codex-only was not debated; add a short reason so the reader can judge.`);
      }
      mapped.set(cf.claude_id, cf.verdict);
    });

    for (const f of findings) {
      if ((f.found_by === 'both' || f.found_by === 'codex') && !mapped.has(f.id)) {
        err(`findings ${f.id}: found_by is "${f.found_by}" but no Codex entry maps to it. ` +
            'The comparison matrix must account for every shared finding.');
      }
    }
  } else if (codex.ran === false) {
    if (codexFindings.length > 0) err('codex.ran is false but codex.findings is not empty.');
    if (codex.transport === 'orca-worker' && codex.dispatch_id) {
      err(`Codex worker is pending (${codex.dispatch_id}); complete it before presenting this as an independent review.`);
    } else if (codex.transport && codex.transport !== 'none') {
      warn('codex.ran is false; transport should be "none" unless an Orca worker is pending.');
    }
  } else if (codex.ran !== undefined) {
    err('codex.ran must be true or false.');
  } else {
    warn('codex is not described; the report will say the independent review did not run.');
  }

  /* prose sections */
  if (!Array.isArray(audit.positives) || audit.positives.length === 0) {
    warn('positives[] is empty. An audit that finds nothing good reads as a grudge; name what works.');
  }
  if (!Array.isArray(audit.patterns) || audit.patterns.length === 0) {
    warn('patterns[] is empty — check whether the issues really are one-offs.');
  }
  if (findings.length > 0 && (!Array.isArray(audit.recommended_actions) || audit.recommended_actions.length === 0)) {
    warn('recommended_actions[] is empty; the audit should end with something to run.');
  }
  for (const [i, action] of (audit.recommended_actions || []).entries()) {
    if (!SEVERITIES.includes(action.priority)) {
      warn(`recommended_actions[${i}].priority should be P0–P3.`);
    }
  }

  /* keep the tail short */
  const counts = severityCounts(findings);
  if (counts.P2 + counts.P3 > 3 * Math.max(1, counts.P0 + counts.P1)) {
    warn(`The tail is long: ${counts.P2} P2 and ${counts.P3} P3 against ` +
         `${counts.P0 + counts.P1} P0/P1. Cut the ones nobody will fix.`);
  }

  return { errors, warnings, counts, pages: routes, total: totalScore(audit) };
}

/* ---- CLI ---------------------------------------------------------------- */

function main() {
  const args = process.argv.slice(2);
  const quiet = args.includes('--quiet');
  const dir = args.find((arg) => !arg.startsWith('--'));

  if (!dir) {
    console.error('Usage: node validate-findings.mjs audits/<slug> [--quiet]');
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

  if (!quiet) {
    for (const message of result.errors) console.error(`ERROR   ${message}`);
    for (const message of result.warnings) console.error(`WARN    ${message}`);
    console.log('');
    console.log(`${result.errors.length} error(s), ${result.warnings.length} warning(s)`);
    const counts = result.counts;
    console.log(`Findings: P0 ${counts.P0} · P1 ${counts.P1} · P2 ${counts.P2} · P3 ${counts.P3}`);
    const band = bandFor(result.total.total);
    console.log(`Score: ${result.total.total}/${result.total.max} (${band.label})`);
  }

  process.exit(result.errors.length > 0 ? 1 : 0);
}

const invokedDirectly =
  process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) main();
