#!/usr/bin/env node
/**
 * Run the independent Codex review through one transport-neutral interface.
 *
 * Start or auto-select a transport:
 *   node run-codex-review.mjs audits/<slug> [--transport auto|codex-cli|orca]
 *
 * Complete an Orca worker after it reports worker_done:
 *   node run-codex-review.mjs audits/<slug> --complete <dispatch_id>
 *
 * Only the audit directory is written. The application repository is passed to
 * Codex for read-only inspection and is never edited by this script.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const TRANSPORTS = new Set(['auto', 'codex-cli', 'orca']);

function usage(exitCode = 0) {
  console.log(`Usage:
  node run-codex-review.mjs <audit-dir> [--transport auto|codex-cli|orca] [--timeout <minutes>]
  node run-codex-review.mjs <audit-dir> --complete <dispatch_id>

The audit directory must contain audit.json and codex/prompt.md. The prompt is
sent verbatim; it must not contain unresolved <…> placeholders.

--timeout defaults to ${DEFAULT_TIMEOUT_MS / 60000} minutes. A Codex CLI run that
exceeds it is killed and reported as a failure, so a stalled review cannot hang
the audit.`);
  process.exit(exitCode);
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) args[key] = true;
    else {
      args[key] = value;
      i++;
    }
  }
  return args;
}

/* Resolve without executing: on Linux a bare `orca` is the GNOME screen reader,
 * and running it just to probe would start speech on the user's machine.
 */
function which(name) {
  if (!name) return null;
  if (name.includes('/')) return existsSync(name) ? name : null;
  for (const dir of (process.env.PATH || '').split(':')) {
    if (!dir) continue;
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function codexAvailable() {
  if (!which('codex')) return false;
  const result = spawnSync('codex', ['--version'], { stdio: 'ignore' });
  return !result.error && result.status === 0;
}

/* A review that stalls must fail visibly. Without a timeout a hung Codex process
 * blocks the whole audit with no output — observed in practice.
 */
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    // Keep live stdout/stderr for a long review, but never inherit the caller's
    // stdin: Codex must not pause for interactive input from the audit shell.
    stdio: options.inherit ? ['ignore', 'inherit', 'inherit'] : ['ignore', 'pipe', 'pipe'],
    cwd: options.cwd,
    maxBuffer: 10 * 1024 * 1024,
    timeout: options.timeoutMs,
    killSignal: 'SIGTERM',
  });
}

function readAudit(dir) {
  const file = join(dir, 'audit.json');
  if (!existsSync(file)) throw new Error(`Missing ${file}`);
  return { file, value: JSON.parse(readFileSync(file, 'utf8')) };
}

function saveAudit(file, audit) {
  writeFileSync(file, `${JSON.stringify(audit, null, 2)}\n`, 'utf8');
}

/* The template's own placeholder markers. Prose in a filled prompt may legitimately
 * contain `<dialog>` or `<img>`, so do not flag every angle bracket.
 */
const PLACEHOLDERS = [
  '<site or app', '<native app name', '<url', '<repo path', '<repo>/audits/', '<branch', '<sha',
  '<route', '<what it does', '<menus', '<empty', '<shared surfaces', '<ios | android | adaptive',
  '<screen>', '<purpose', '<stack>', '<swiftui/uikit', '<compose/views', '<react native', '<flutter',
];

function requiredFiles(dir) {
  const promptPath = join(dir, 'codex', 'prompt.md');
  if (!existsSync(promptPath)) throw new Error(`Missing ${promptPath}`);
  const prompt = readFileSync(promptPath, 'utf8');
  const leftover = PLACEHOLDERS.find((marker) => prompt.toLowerCase().includes(marker));
  if (leftover) {
    throw new Error(`Unresolved placeholder "${leftover}" in ${promptPath}; fill the blind review prompt first.`);
  }
  return { promptPath, prompt };
}

function repoFrom(audit) {
  const repo = audit.audit && audit.audit.repo;
  if (typeof repo !== 'string' || !repo.trim()) throw new Error('audit.repo is required.');
  const resolved = resolve(repo);
  if (!existsSync(resolved)) throw new Error(`audit.repo does not exist: ${resolved}`);
  return resolved;
}

function reviewPath(dir) {
  return join(dir, 'codex', 'review.md');
}

function setPending(auditFile, audit, transport, extra = {}) {
  audit.codex = {
    ...(audit.codex || {}),
    ran: false,
    status: 'running',
    error: null,
    transport,
    review_path: 'codex/review.md',
    findings: [],
    ...extra,
  };
  saveAudit(auditFile, audit);
}

function setComplete(auditFile, audit, transport, version) {
  audit.codex = {
    ...(audit.codex || {}),
    ran: true,
    status: 'complete',
    error: null,
    transport,
    version: version || audit.codex?.version || '',
    review_path: 'codex/review.md',
    dispatch_id: null,
    findings: Array.isArray(audit.codex?.findings) ? audit.codex.findings : [],
  };
  saveAudit(auditFile, audit);
}

/* A failed attempt must not leave a previous run's `ran: true` standing: the
 * report would claim an independent review that did not happen this time.
 */
function setFailed(auditFile, audit, transport, message) {
  audit.codex = {
    ...(audit.codex || {}),
    ran: false,
    status: 'failed',
    error: String(message || 'Review failed.'),
    transport,
    review_path: 'codex/review.md',
    findings: [],
  };
  saveAudit(auditFile, audit);
}

/* Availability is checked before running anything, so a review that fails midway
 * never triggers a second paid review on another transport.
 */
function codexAvailability() {
  if (!codexAvailable()) {
    return { ok: false, reason: 'Codex CLI is not installed (npm i -g @openai/codex).' };
  }
  if (!process.env.OPENAI_API_KEY && !process.env.CODEX_API_KEY && !process.env.CODEX_ACCESS_TOKEN) {
    const auth = run('codex', ['login', 'status']);
    const authText = `${auth.stdout || ''}\n${auth.stderr || ''}`;
    if (auth.status !== 0 || /not logged in|not authenticated/i.test(authText)) {
      return { ok: false, reason: 'Codex CLI is installed but not authenticated (run `codex login`).' };
    }
  }
  return { ok: true };
}

function orcaAvailability() {
  const command = orcaCommand();
  if (!command) return { ok: false, reason: 'Orca is not installed.' };
  const runtime = run(command, ['orchestration', 'run-current', '--json']);
  if (runtime.error || runtime.status !== 0) {
    return { ok: false, reason: `Orca is not running (checked with ${command}); start the Orca app.` };
  }
  return { ok: true, command };
}

function failRun(auditFile, audit, transport, message) {
  setFailed(auditFile, audit, transport, message);
  throw new Error(message);
}

function runCli(dir, auditFile, audit, prompt, timeoutMs) {
  setPending(auditFile, audit, 'codex-cli');
  let repo;
  try {
    repo = repoFrom(audit);
  } catch (error) {
    failRun(auditFile, audit, 'codex-cli', error.message);
  }
  if (!codexAvailable()) {
    failRun(auditFile, audit, 'codex-cli', 'Codex CLI is not installed. Install @openai/codex and run codex login.');
  }
  if (!process.env.OPENAI_API_KEY && !process.env.CODEX_API_KEY && !process.env.CODEX_ACCESS_TOKEN) {
    const auth = run('codex', ['login', 'status']);
    const authText = `${auth.stdout || ''}\n${auth.stderr || ''}`;
    if (auth.status !== 0 || /not logged in|not authenticated/i.test(authText)) {
      failRun(auditFile, audit, 'codex-cli', 'Codex CLI is not authenticated. Run `codex login` or set OPENAI_API_KEY.');
    }
  }

  const versionResult = run('codex', ['--version']);
  const version = (versionResult.stdout || '').trim().split('\n')[0];
  const output = reviewPath(dir);
  const cliArgs = [
    'exec',
    '--sandbox', 'read-only',
    '--cd', repo,
  ];
  // Codex otherwise pauses on a fixture or source export that is not a Git
  // checkout. This flag only relaxes repository detection; it does not grant
  // write access or bypass Codex's trust/approval policy.
  if (!existsSync(join(repo, '.git'))) cliArgs.push('--skip-git-repo-check');
  cliArgs.push('-o', output, prompt);
  const result = run('codex', cliArgs, { inherit: true, timeoutMs });

  const failure =
    result.error && result.error.code === 'ETIMEDOUT'
      ? `Codex CLI timed out after ${Math.round(timeoutMs / 60000)} minutes.`
      : result.error
        ? `Codex CLI failed to start: ${result.error.message}`
        : result.status !== 0
          ? `Codex CLI exited with status ${result.status}. ` +
            'Check the terminal output above: quota/billing and authentication failures surface there.'
          : !existsSync(output)
            ? `Codex exited successfully but did not write ${output}.`
            : null;

  if (failure) {
    setFailed(auditFile, audit, 'codex-cli', failure);
    throw new Error(failure);
  }

  setComplete(auditFile, audit, 'codex-cli', version);
  console.log(`Codex review complete via codex-cli: ${output}`);
}

function orcaCommand() {
  if (process.env.ORCA_CLI_COMMAND && which(process.env.ORCA_CLI_COMMAND)) {
    return process.env.ORCA_CLI_COMMAND;
  }
  for (const candidate of ['orca-ide', 'orca-dev', 'orca']) {
    if (which(candidate)) return candidate;
  }
  return null;
}

function startOrca(dir, auditFile, audit, promptPath, command) {
  if (!command) throw new Error('Orca is not installed.');

  const title = `Independent UI audit — ${audit.audit?.title || audit.audit?.target || 'site'}`;
  const result = run(command, [
    'orchestration', 'worker-start',
    '--spec-file', promptPath,
    '--worktree', 'current',
    '--agent', 'codex',
    '--task-title', title,
    '--json',
  ]);
  if (result.error) throw new Error(`Orca failed to start: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`Orca worker-start failed: ${(result.stderr || '').trim() || `status ${result.status}`}`);
  }

  let receipt;
  try {
    receipt = JSON.parse(result.stdout);
  } catch {
    throw new Error(`Orca returned non-JSON output:\n${result.stdout}`);
  }
  const dispatch = receipt.dispatch_id || receipt.dispatchId || receipt.dispatch?.id;
  if (!dispatch) throw new Error(`Orca receipt has no dispatch id:\n${result.stdout}`);

  setPending(auditFile, audit, 'orca-worker', { dispatch_id: dispatch });
  console.log(`Codex worker started via Orca: ${dispatch}`);
  console.log('Wait for worker_done, then complete it with:');
  console.log(`  node ${process.argv[1]} ${dir} --complete ${dispatch}`);
}

function completeOrca(dir, auditFile, audit, dispatch) {
  const command = orcaCommand();
  if (!command) throw new Error('Orca is not installed.');

  const result = run(command, [
    'orchestration', 'worker-read',
    '--dispatch', dispatch,
    '--source', 'transcript',
  ]);
  if (result.error) throw new Error(`Could not read Orca worker: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`Orca worker-read failed: ${(result.stderr || '').trim() || `status ${result.status}`}`);
  }
  if (!result.stdout.trim()) throw new Error('Orca returned an empty transcript.');

  const output = reviewPath(dir);
  writeFileSync(output, result.stdout, 'utf8');
  setComplete(auditFile, audit, 'orca-worker', 'Codex via Orca');
  console.log(`Codex review complete via orca-worker: ${output}`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args._.length === 0) usage(args.help ? 0 : 2);

  const dir = resolve(args._[0]);
  const { file: auditFile, value: audit } = readAudit(dir);
  const complete = typeof args.complete === 'string' ? args.complete : null;

  if (complete) {
    completeOrca(dir, auditFile, audit, complete);
    return;
  }

  const requested = args.transport || 'auto';
  if (!TRANSPORTS.has(requested)) {
    throw new Error(`Unknown transport "${requested}". Use auto, codex-cli or orca.`);
  }
  const { promptPath, prompt } = requiredFiles(dir);
  repoFrom(audit);

  const timeoutMinutes = Number(args.timeout) > 0 ? Number(args.timeout) : DEFAULT_TIMEOUT_MS / 60000;
  const timeoutMs = timeoutMinutes * 60 * 1000;

  const failures = [];

  if (requested === 'codex-cli' || requested === 'auto') {
    const codex = codexAvailability();
    if (codex.ok) {
      runCli(dir, auditFile, audit, prompt, timeoutMs);
      return;
    }
    failures.push(`codex-cli: ${codex.reason}`);
    if (requested === 'codex-cli') throw new Error(codex.reason);
    console.warn(`Skipping codex-cli: ${codex.reason}`);
  }

  if (requested === 'orca' || requested === 'auto') {
    const orca = orcaAvailability();
    if (orca.ok) {
      if (requested === 'auto' && failures.length) {
        console.warn('Using Orca Codex worker as the available independent-review transport.');
      }
      startOrca(dir, auditFile, audit, promptPath, orca.command);
      return;
    }
    failures.push(`orca: ${orca.reason}`);
    if (requested === 'orca') throw new Error(orca.reason);
  }

  throw new Error(`No independent-review transport is available:\n  ${failures.join('\n  ')}`);
}

try {
  main();
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exit(1);
}
