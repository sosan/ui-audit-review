#!/usr/bin/env node
/**
 * Resolve a Codex auth file without reading or printing its contents.
 *
 * Usage:
 *   node resolve-codex-auth.mjs
 *   CODEX_AUTH_FILE=/path/to/auth.json node resolve-codex-auth.mjs
 *
 * This is a host-side helper for the devcontainer. Codex may use OS-secure
 * storage instead of auth.json; in that case the output says so and the caller
 * should use OPENAI_API_KEY or an interactive login instead of guessing.
 *
 * The path selection is exported as a pure function so it can be tested for
 * platforms this machine cannot run (tests/run-codex-auth-tests.mjs).
 */

import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, win32, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

function defaultExists(path) {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {object} [context]
 * @param {string} [context.platform] process.platform value
 * @param {Record<string, string|undefined>} [context.env]
 * @param {string} [context.home] home directory
 * @param {(path: string) => boolean} [context.exists] file-existence probe
 */
export function resolveCodexAuth(context = {}) {
  const platform = context.platform || process.platform;
  const env = context.env || process.env;
  const home = context.home || homedir();
  const exists = context.exists || defaultExists;
  const pathApi = platform === 'win32' ? win32 : posix;
  const candidates = [];

  const add = (path, source) => {
    if (!path) return;
    const resolved = pathApi.resolve(path);
    if (!candidates.some((candidate) => candidate.path === resolved)) {
      candidates.push({ path: resolved, source });
    }
  };

  if (env.CODEX_AUTH_FILE) add(env.CODEX_AUTH_FILE, 'CODEX_AUTH_FILE');
  if (env.CODEX_HOME) add(pathApi.join(env.CODEX_HOME, 'auth.json'), 'CODEX_HOME');

  if (platform === 'win32') {
    const userProfile = env.USERPROFILE || home;
    add(pathApi.join(userProfile, '.codex', 'auth.json'), 'Windows USERPROFILE');
    if (env.APPDATA) add(pathApi.join(env.APPDATA, 'codex', 'auth.json'), 'Windows APPDATA');
  } else {
    add(pathApi.join(home, '.codex', 'auth.json'), platform === 'darwin' ? 'macOS home' : 'Linux home');
  }

  const existing = candidates.filter((candidate) => exists(candidate.path));
  const hasApiCredential = Boolean(env.OPENAI_API_KEY || env.CODEX_API_KEY || env.CODEX_ACCESS_TOKEN);

  let recommendation;
  if (existing.length) {
    recommendation = 'Mount this file read-only and copy it into an ephemeral CODEX_HOME in the container.';
  } else if (hasApiCredential) {
    recommendation = 'Use the existing API credential environment variable; no auth file was found.';
  } else {
    recommendation = 'No auth file was found. Codex may use OS-secure storage; use an API key or interactive login.';
  }

  return {
    platform,
    home,
    codexHome: env.CODEX_HOME || null,
    authFile: existing[0]?.path || null,
    source: existing[0]?.source || null,
    hasApiCredential,
    candidates,
    recommendation,
  };
}

function main() {
  console.log(JSON.stringify(resolveCodexAuth(), null, 2));
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) main();