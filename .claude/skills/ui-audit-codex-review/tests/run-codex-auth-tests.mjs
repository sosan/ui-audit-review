#!/usr/bin/env node
/**
 * Path-selection tests for resolve-codex-auth.mjs.
 *
 * These simulate the platforms this machine cannot run (win32, darwin) by
 * injecting a context, so a Windows or macOS path bug is caught on Linux CI.
 *
 * Run:
 *   node tests/run-codex-auth-tests.mjs
 */

import { resolveCodexAuth } from '../scripts/resolve-codex-auth.mjs';

let passed = 0;
const failures = [];

function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed++;
  else failures.push({ name, actual, expected });
}

const existsIn = (paths) => (candidate) => paths.includes(candidate);

/* Linux: default home path exists */
check(
  'linux: HOME/.codex/auth.json',
  resolveCodexAuth({
    platform: 'linux',
    env: {},
    home: '/home/ana',
    exists: existsIn(['/home/ana/.codex/auth.json']),
  }).authFile,
  '/home/ana/.codex/auth.json',
);

/* Linux: nothing present, no API credential */
const linuxNone = resolveCodexAuth({
  platform: 'linux',
  env: {},
  home: '/home/ana',
  exists: () => false,
});
check('linux: no file -> authFile null', linuxNone.authFile, null);
check('linux: no file -> hasApiCredential false', linuxNone.hasApiCredential, false);
check(
  'linux: no file -> recommends API key or login',
  /API key or interactive login/.test(linuxNone.recommendation),
  true,
);

/* Linux: no file, API key present */
const linuxKey = resolveCodexAuth({
  platform: 'linux',
  env: { OPENAI_API_KEY: 'x' },
  home: '/home/ana',
  exists: () => false,
});
check('linux: API key -> hasApiCredential true', linuxKey.hasApiCredential, true);
check(
  'linux: API key -> recommends environment variable',
  /API credential environment variable/.test(linuxKey.recommendation),
  true,
);

/* macOS uses the same home layout */
check(
  'darwin: HOME/.codex/auth.json',
  resolveCodexAuth({
    platform: 'darwin',
    env: {},
    home: '/Users/ana',
    exists: existsIn(['/Users/ana/.codex/auth.json']),
  }).source,
  'macOS home',
);

/* Windows: USERPROFILE path */
check(
  'win32: USERPROFILE/.codex/auth.json',
  resolveCodexAuth({
    platform: 'win32',
    env: { USERPROFILE: 'C:\\Users\\Ana' },
    home: 'C:\\Users\\Ana',
    exists: existsIn(['C:\\Users\\Ana\\.codex\\auth.json']),
  }).authFile,
  'C:\\Users\\Ana\\.codex\\auth.json',
);

/* Windows: APPDATA fallback when USERPROFILE has no auth.json */
check(
  'win32: APPDATA fallback',
  resolveCodexAuth({
    platform: 'win32',
    env: { USERPROFILE: 'C:\\Users\\Ana', APPDATA: 'C:\\Users\\Ana\\AppData\\Roaming' },
    home: 'C:\\Users\\Ana',
    exists: existsIn(['C:\\Users\\Ana\\AppData\\Roaming\\codex\\auth.json']),
  }).source,
  'Windows APPDATA',
);

/* CODEX_HOME wins over the platform default */
check(
  'CODEX_HOME override',
  resolveCodexAuth({
    platform: 'linux',
    env: { CODEX_HOME: '/opt/codex' },
    home: '/home/ana',
    exists: existsIn(['/opt/codex/auth.json', '/home/ana/.codex/auth.json']),
  }).authFile,
  '/opt/codex/auth.json',
);

/* CODEX_AUTH_FILE wins over everything */
check(
  'CODEX_AUTH_FILE takes precedence',
  resolveCodexAuth({
    platform: 'win32',
    env: {
      CODEX_AUTH_FILE: 'D:\\secrets\\auth.json',
      CODEX_HOME: 'C:\\codex',
      USERPROFILE: 'C:\\Users\\Ana',
    },
    home: 'C:\\Users\\Ana',
    exists: existsIn([
      'D:\\secrets\\auth.json',
      'C:\\codex\\auth.json',
      'C:\\Users\\Ana\\.codex\\auth.json',
    ]),
  }).source,
  'CODEX_AUTH_FILE',
);

/* Only an existing file is returned, not the first candidate */
check(
  'skips candidates that do not exist',
  resolveCodexAuth({
    platform: 'win32',
    env: { USERPROFILE: 'C:\\Users\\Ana', APPDATA: 'C:\\Users\\Ana\\AppData\\Roaming' },
    home: 'C:\\Users\\Ana',
    exists: existsIn(['C:\\Users\\Ana\\AppData\\Roaming\\codex\\auth.json']),
  }).authFile,
  'C:\\Users\\Ana\\AppData\\Roaming\\codex\\auth.json',
);

/* Candidate list never includes credential contents, only paths */
const shape = resolveCodexAuth({
  platform: 'linux',
  env: {},
  home: '/home/ana',
  exists: () => false,
});
check('result has no secret-looking keys', Object.keys(shape).sort(), [
  'authFile',
  'candidates',
  'codexHome',
  'hasApiCredential',
  'home',
  'platform',
  'recommendation',
  'source',
]);

if (failures.length) {
  console.error(`${failures.length} test(s) failed, ${passed} passed\n`);
  for (const failure of failures) {
    console.error(`FAIL  ${failure.name}`);
    console.error(`  actual:   ${JSON.stringify(failure.actual)}`);
    console.error(`  expected: ${JSON.stringify(failure.expected)}`);
  }
  process.exit(1);
}

console.log(`${passed} tests passed`);