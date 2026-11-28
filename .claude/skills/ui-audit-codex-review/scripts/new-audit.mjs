#!/usr/bin/env node
/**
 * new-audit.mjs — scaffold an audit directory with the right shape.
 *
 * Usage:
 *   node new-audit.mjs <slug> --target "<what you are auditing>" --repo <path> [--platform web|ios|android|adaptive] [--url <url>] [--root audits]
 *
 * Creates:
 *   audits/<slug>-<YYYYMMDD>/
 *     audit.json          the single source of truth (seeded, mostly empty)
 *     scope.md            the surface inventory to fill in and confirm
 *     evidence/           screenshots, axe JSON, traces
 *     findings/           one fragment per subagent
 *     perf/               raw traces and Lighthouse JSON
 *     codex/prompt.md     the blind review prompt, ready to fill in
 *
 * The seed is deliberately invalid: validate-findings.mjs will refuse it until
 * the scores and the not-tested list are filled in. That is the point — an
 * audit directory that exists but was never filled in should not look finished.
 */

import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        args[key] = true;
      } else if (key === 'url') {
        args.url = [].concat(args.url || [], next);
        i++;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function gitCommit(repo) {
  try {
    return execFileSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

function today() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return {
    iso: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    stamp: `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`,
  };
}

const PLATFORMS = ['web', 'ios', 'android', 'adaptive'];

const NATIVE_SCOPE = (target, platform) => `# Scope — ${target}

Platform: ${platform}
This is a source audit. No browser tooling applies.

## Target

- Repo:
- Commit:
- App target / module:
- Design system or theme source:
- Auth or seeded state:

## Surfaces

| Screen | Purpose | States | In scope? |
|---|---|---|---|
| | | default, empty, loading, error | yes |

## Platform surfaces

- Navigation structure:
- Dialogs, sheets, menus:
- Forms and keyboard/IME behavior:
- Gestures and system back:
- Deep links and notifications:

## Sizes and appearances

- [ ] Phone portrait
- [ ] Phone landscape
- [ ] Tablet / windowed
- [ ] Light appearance
- [ ] Dark appearance
- [ ] Large text / font scale

## Out of scope

-

## Confirm with the user

- [ ] Screens confirmed
- [ ] States confirmed
- [ ] Simulator/device evidence available or explicitly not tested
- [ ] Out-of-scope list confirmed
`;

const scopeTemplate = (slug, target) => `# Scope — ${target}

Fill this in before spending time on evidence, and confirm it with the user.
This is the same list Codex gets; if it changes, send Codex the new one.

## Target

- URL(s):
- Repo:
- Commit:
- Design system file (tokens, theme CSS):
- Auth: none | staging credentials provided | behind sign-in (out of scope)

## Themes

- [ ] Day
- [ ] Night

How the theme is switched in this product (media query, class, storage key):

## Viewports

- [ ] 1440×900 desktop
- [ ] 390×844 phone

## Pages and routes

| Route | What it does | States to cover | In scope? |
|---|---|---|---|
| / | | default, empty, loading, error | yes |

## Shared surfaces

- Menus:
- Dialogs:
- Forms:
- Tabs:
- Drag and drop:
- Keyboard shortcuts:
- Deep links / shared links:

## Out of scope

-

## Confirm with the user

- [ ] Page list confirmed
- [ ] States confirmed
- [ ] Out-of-scope list confirmed
- [ ] Signed-in areas: accessible or excluded?
`;

function main() {
  const args = parseArgs(process.argv.slice(2));
  const slugBase = args._[0];

  if (!slugBase || args.help) {
    console.log(`Usage: node new-audit.mjs <slug> --target "<what you are auditing>" --repo <path> [--url <url>] [--root audits]`);
    process.exit(args.help ? 0 : 2);
  }

  const target = typeof args.target === 'string' ? args.target : slugBase;
  const platform = typeof args.platform === 'string' ? args.platform : 'web';
  if (!PLATFORMS.includes(platform)) {
    console.error(`Unsupported platform "${platform}". Use web, ios, android or adaptive.`);
    process.exit(2);
  }
  const repo = typeof args.repo === 'string' ? args.repo : process.cwd();
  const root = typeof args.root === 'string' ? args.root : 'audits';
  const dateParts = typeof args.date === 'string' ? { iso: args.date, stamp: args.date.replace(/-/g, '') } : today();
  const date = dateParts.iso;

  const stamp = dateParts.stamp;
  const slug = `${slugBase}-${stamp}`;
  const dir = resolve(root, slug);

  if (existsSync(dir)) {
    console.error(`Refusing to overwrite an existing audit: ${dir}`);
    process.exit(1);
  }

  for (const sub of ['', 'evidence', 'findings', 'perf', 'codex']) {
    mkdirSync(join(dir, sub), { recursive: true });
  }

  const urls = Array.isArray(args.url) ? args.url : typeof args.url === 'string' ? [args.url] : [];
  const isNative = platform !== 'web';
  const dimensions = isNative
    ? ['accessibility', 'performance', 'theming', 'conformance', 'adaptivity']
    : ['accessibility', 'performance', 'theming', 'responsive', 'integrity'];

  const seed = {
    audit: {
      slug,
      title: target,
      target,
      platform,
      urls,
      repo,
      commit: gitCommit(repo),
      date,
      auditor: 'Claude + Codex cross-check',
      standard: isNative
        ? (platform === 'ios' ? 'Apple HIG + iOS accessibility' : 'Material 3 + Android accessibility')
        : 'WCAG 2.2 AA',
      themes: isNative ? ['light', 'dark'] : ['day', 'night'],
      viewports: isNative ? ['phone', 'tablet'] : ['1440x900', '390x844'],
      tools: '',
      scope_in: [],
      scope_out: [],
      not_tested: [],
      method: '',
    },
    scores: Object.fromEntries(dimensions.map((dim) => [dim, { score: null, key_finding: '' }])),
    integrity: { verdict: '', summary: '', evidence: [] },
    pages: [],
    performance: { method: '', rows: [] },
    patterns: [],
    positives: [],
    findings: [],
    codex: { ran: false, status: 'none', error: null, transport: 'none', version: '', review_path: '', dispatch_id: null, findings: [] },
    recommended_actions: [],
  };

  writeFileSync(join(dir, 'audit.json'), `${JSON.stringify(seed, null, 2)}\n`, 'utf8');
  writeFileSync(
    join(dir, 'scope.md'),
    isNative ? NATIVE_SCOPE(target, platform) : scopeTemplate(slug, target),
    'utf8',
  );

  const promptTemplate = join(
    HERE, '..', 'references',
    isNative ? 'native-prompt.template.txt' : 'codex-prompt.template.txt',
  );
  if (existsSync(promptTemplate)) {
    writeFileSync(join(dir, 'codex', 'prompt.md'), readFileSync(promptTemplate, 'utf8'), 'utf8');
  }

  console.log(`Created ${dir} (${platform} audit)`);
  console.log(`  ${join(dir, 'audit.json')}   — the data the report is generated from`);
  console.log(`  ${join(dir, 'scope.md')}      — fill in and confirm with the user`);
  console.log(`  ${join(dir, 'codex', 'prompt.md')} — fill in, then send it to Codex`);
  console.log('');
  console.log(`Tip: ${root}/ holds screenshots and traces. Add it to .gitignore`);
  console.log('unless the reports are meant to be committed.');
  console.log('');
  console.log('Next: fill scope.md, confirm it, then start Phase 2.');
}

main();
