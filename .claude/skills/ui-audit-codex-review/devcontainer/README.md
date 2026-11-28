# Devcontainer

Use this when the host lacks Chromium, Lighthouse, axe or the Codex CLI — the usual case on a locked-down machine, and the case that triggered this setup.

## Open it

**VS Code / Cursor / Dev Containers extension**

1. Command palette → *Dev Containers: Open Folder in Container…* → pick the repository root.
2. The extension finds `.devcontainer/`. There is none at the root here on purpose; point it at this file instead via *Dev Containers: Reopen in Container* after copying the folder, or use the manual path below.

**Manual Docker**

```bash
docker build -t ui-audit-codex-review .claude/skills/ui-audit-codex-review/devcontainer
docker run --rm -it --shm-size=1g \
  -v "$PWD":/workspace -w /workspace \
  -v "$HOME/.claude:/home/node/.claude" \
  -e CHROME_PATH=/usr/bin/chromium \
  ui-audit-codex-review bash
```

Inside: `python3 .claude/skills/ui-audit-codex-review/scripts/preflight.py` should show everything `ok`.

## Chrome MCP inside the container

Claude Code must run where it can launch the MCP server. Add it there:

```bash
claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest --headless --isolated
```

`CHROME_PATH=/usr/bin/chromium` is already set in the image. Flags change between releases: confirm with `npx -y chrome-devtools-mcp@latest --help`, and set `--executablePath` if the server cannot find the browser.

## Codex inside the container

The image installs `@openai/codex`. It is not authenticated, and `codex login` is
awkward in a container because it opens a browser flow. Reuse the credentials the
host already has instead of asking for a token.

**First detect the host platform and credential shape.** Do not assume that a
ChatGPT login always creates `auth.json`; newer Codex builds may use OS-secure
storage. Run this from the skill directory:

```bash
node scripts/resolve-codex-auth.mjs
```

The resolver prints only paths and a recommendation, never credential contents.
It checks `CODEX_AUTH_FILE`, `CODEX_HOME`, and then the platform defaults:

| Host | Candidate path |
|---|---|
| Linux | `$HOME/.codex/auth.json` |
| macOS | `$HOME/.codex/auth.json` |
| Windows | `%USERPROFILE%\\.codex\\auth.json`, then `%APPDATA%\\codex\\auth.json` |

**1. If an auth file exists, mount only that file read-only.** Do not mount the
whole Codex home: it also contains thread history, SQLite state and logs.

Linux/macOS Bash:

```bash
AUTH_FILE="$(node scripts/resolve-codex-auth.mjs | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).authFile||""))')"
test -n "$AUTH_FILE" || { echo "No auth file; use the API-key or interactive path."; exit 1; }
docker run --rm -it --shm-size=1g \
  -v "$PWD":/workspace -w /workspace \
  -v "$AUTH_FILE:/host-codex-auth:ro" \
  -e CODEX_HOME=/home/node/codex-home \
  ui-audit-codex-review sh -lc '
    mkdir -p "$CODEX_HOME" &&
    cp /host-codex-auth "$CODEX_HOME/auth.json" &&
    chmod 600 "$CODEX_HOME/auth.json" &&
    exec bash
  '
```

Windows PowerShell (Docker Desktop):

```powershell
$auth = if ($env:CODEX_AUTH_FILE) { $env:CODEX_AUTH_FILE } elseif ($env:CODEX_HOME) { Join-Path $env:CODEX_HOME 'auth.json' } elseif (Test-Path (Join-Path $env:USERPROFILE '.codex\auth.json')) { Join-Path $env:USERPROFILE '.codex\auth.json' } elseif ($env:APPDATA -and (Test-Path (Join-Path $env:APPDATA 'codex\auth.json'))) { Join-Path $env:APPDATA 'codex\auth.json' } else { $null }
if (-not $auth) { throw 'No Codex auth file found; use OPENAI_API_KEY or interactive login.' }
docker run --rm -it --shm-size=1g `
  -v "${PWD}:/workspace" -w /workspace `
  -v "${auth}:/host-codex-auth:ro" `
  -e CODEX_HOME=/home/node/codex-home `
  ui-audit-codex-review sh -lc 'mkdir -p "$CODEX_HOME" && cp /host-codex-auth "$CODEX_HOME/auth.json" && chmod 600 "$CODEX_HOME/auth.json" && exec bash'
```

Verify inside the container:

```bash
codex login status     # should print "Logged in using ChatGPT"
codex --version
```

**2. If no auth file exists, configure an API key already held by the host.**

This Codex CLI version does not configure persistent authentication merely by
receiving `OPENAI_API_KEY`; use its supported `codex login --with-api-key` flow.
The key is written only to the container's ephemeral `CODEX_HOME`.

Linux/macOS Bash:

```bash
docker run --rm -it --shm-size=1g \
  -v "$PWD":/workspace -w /workspace \
  -e OPENAI_API_KEY="$OPENAI_API_KEY" \
  -e CODEX_HOME=/home/node/codex-home \
  ui-audit-codex-review sh -lc '
    mkdir -p "$CODEX_HOME" &&
    printf "%s" "$OPENAI_API_KEY" | codex login --with-api-key &&
    exec bash
  '
```

Windows PowerShell:

```powershell
docker run --rm -it --shm-size=1g `
  -v "${PWD}:/workspace" -w /workspace `
  -e OPENAI_API_KEY="${env:OPENAI_API_KEY}" `
  -e CODEX_HOME=/home/node/codex-home `
  ui-audit-codex-review sh -lc 'mkdir -p "$CODEX_HOME" && printf "%s" "$OPENAI_API_KEY" | codex login --with-api-key && exec bash'
```

Verify inside the container:

```bash
codex login status
codex exec --sandbox read-only --cd /workspace "Say OK and stop."
```

The key must already be in the host environment. Never paste it into chat, a
prompt file, `audit.json` or a tracked `.env`.

**3. Interactive login is the fallback.** It needs a browser callback reachable
from the container (`--network host` on Linux, or Docker Desktop networking on
Windows/macOS), so it is less reliable than the two non-interactive paths.

`run-codex-review.mjs` accepts the authentication configured in `CODEX_HOME`. If
neither a valid auth file nor a configured API key is present, it stops clearly
instead of starting a review that will fail.

## Notes

- `--shm-size=1g` avoids Chromium crashes on heavy pages.
- The image runs as `node`, so sandboxing works without `--no-sandbox`.
- Screenshots and Lighthouse JSON end up under `audits/<slug>/` in the mounted workspace.
- If the app under test needs a backend, start it on the host and use `http://host.docker.internal:<port>` from inside the container (Linux: add `--add-host=host.docker.internal:host-gateway`).
- Snap-packaged Chromium on the host often blocks CDP automation; that is one more reason to use this image.
