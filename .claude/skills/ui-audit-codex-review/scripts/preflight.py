#!/usr/bin/env python3
"""Report which audit tools are available.

Cross-platform preflight: works on Linux, macOS and Windows.

Usage:
    python scripts/preflight.py

Exits 0 always. Missing tools are reported, not fatal: the agent decides
fallbacks (or asks the user) from the output.

Authentication state is probed with `codex login status`. No token, key or
credential file content is ever printed.
"""

from __future__ import annotations

import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

WIDTH = 22
IS_WINDOWS = os.name == "nt"
IS_MAC = sys.platform == "darwin"
IS_LINUX = sys.platform.startswith("linux")


def say(label: str, value: str) -> None:
    print(f"{label:<{WIDTH}} {value}")


def which(name: str) -> str | None:
    """Resolve an executable without running it."""
    if not name:
        return None
    if os.sep in name or (os.altsep and os.altsep in name):
        return name if Path(name).is_file() else None
    return shutil.which(name)


def run(command: list[str], timeout: int = 20) -> tuple[int, str]:
    """Run a probe command. Returns (exit code, combined output)."""
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        return result.returncode, f"{result.stdout}\n{result.stderr}".strip()
    except (OSError, subprocess.SubprocessError) as error:
        return 1, str(error)


def first_line(text: str) -> str:
    for line in text.splitlines():
        if line.strip():
            return line.strip()
    return ""


def browser_candidates() -> list[str]:
    """Ordered candidates, most specific first, per platform."""
    candidates: list[str] = []
    env_chrome = os.environ.get("CHROME_PATH")
    if env_chrome:
        candidates.append(env_chrome)

    if IS_WINDOWS:
        program_files = os.environ.get("ProgramFiles", r"C:\Program Files")
        program_files_x86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        local_app_data = os.environ.get("LOCALAPPDATA", "")
        candidates += [
            str(Path(program_files) / "Google/Chrome/Application/chrome.exe"),
            str(Path(program_files_x86) / "Google/Chrome/Application/chrome.exe"),
            str(Path(local_app_data) / "Google/Chrome/Application/chrome.exe") if local_app_data else "",
            str(Path(program_files) / "Microsoft/Edge/Application/msedge.exe"),
            "chrome", "chrome.exe", "msedge", "msedge.exe", "chromium",
        ]
    elif IS_MAC:
        candidates += [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "google-chrome", "chromium",
        ]
    else:
        candidates += [
            "google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
        ]
    return [candidate for candidate in candidates if candidate]


def find_browser() -> str | None:
    for candidate in browser_candidates():
        resolved = which(candidate)
        if resolved:
            return resolved
    return None


def codex_authenticated(codex: str) -> tuple[bool, str]:
    """Probe auth state without printing credentials."""
    if os.environ.get("OPENAI_API_KEY") or os.environ.get("CODEX_API_KEY") or os.environ.get("CODEX_ACCESS_TOKEN"):
        return True, "environment credential"
    status, output = run([codex, "login", "status"])
    if status != 0 or re.search(r"not logged in|not authenticated", output, re.IGNORECASE):
        return False, ""
    return True, first_line(output)


def orca_candidates() -> list[str]:
    candidates = ["orca-ide", "orca-dev"]
    # On Linux a bare `orca` is the GNOME screen reader: running it would start
    # speech on the user's machine. Only consider it where that cannot happen.
    if not IS_LINUX:
        candidates.append("orca")
    return candidates


def main() -> int:
    print("== Audit tool preflight ==")
    print(f"{'platform':<{WIDTH}} {sys.platform} ({platform.machine()})")

    # Node toolchain
    node = which("node")
    if node:
        _, version = run([node, "--version"])
        say("node", f"ok ({first_line(version)})")
        match = re.match(r"v?(\d+)", first_line(version))
        major = int(match.group(1)) if match else 0
        if major and major < 20:
            say("node scripts", "WARN — Node 20+ recommended")
        else:
            say("node scripts", "ok")
    else:
        say("node", "MISSING (required for scaffold, validation and report)")

    npm = which("npm")
    if npm:
        _, version = run([npm, "--version"])
        say("npm", f"ok ({first_line(version)})")
    else:
        say("npm", "MISSING")

    # Browser
    browser = find_browser()
    if not browser:
        say("browser", "MISSING (need Chrome/Chromium for MCP, Lighthouse and axe)")
    elif "/snap/" in browser:
        say("browser", f"found ({browser}) — snap build often blocks CDP automation; prefer the devcontainer")
    else:
        say("browser", f"ok ({browser})")

    # Lighthouse
    lighthouse = which("lighthouse")
    if lighthouse:
        _, version = run([lighthouse, "--version"])
        say("lighthouse", f"ok ({first_line(version)})")
    elif which("npx") or which("npx.cmd"):
        say("lighthouse", "not global — use: npx -y lighthouse <url> --output=json")
    else:
        say("lighthouse", "MISSING")

    # axe
    axe = which("axe")
    if axe:
        say("axe", "ok")
    elif which("npx") or which("npx.cmd"):
        say("axe", "not global — use: npx -y @axe-core/cli <url> --chromedriver-path <driver>")
    else:
        say("axe", "MISSING")

    # ChromeDriver (axe CLI needs a driver matching the browser)
    driver = which("chromedriver") or which("chromedriver.exe")
    if driver:
        _, version = run([driver, "--version"])
        say("chromedriver", f"ok ({first_line(version)})")
    else:
        say("chromedriver", "MISSING (axe CLI needs it; the devcontainer ships one)")

    # Codex CLI
    codex = which("codex")
    if codex:
        _, version = run([codex, "--version"])
        authenticated, detail = codex_authenticated(codex)
        if authenticated:
            suffix = f", {detail}" if detail else ", authenticated"
            say("codex", f"ok ({first_line(version)}{suffix})")
        else:
            say("codex", f"ok ({first_line(version)}) but not authenticated — run: codex login")
    else:
        say("codex", "MISSING — npm i -g @openai/codex (then codex login or OPENAI_API_KEY)")

    # Orca
    orca = None
    env_orca = os.environ.get("ORCA_CLI_COMMAND")
    if env_orca and which(env_orca):
        orca = env_orca
    else:
        for candidate in orca_candidates():
            resolved = which(candidate)
            if resolved:
                orca = resolved
                break
    if orca:
        status, _ = run([orca, "orchestration", "run-current", "--json"])
        if status == 0:
            say("orca", f"ok ({orca}, running) — Codex worker available")
        else:
            say("orca", f"found ({orca}) but the Orca app is not running — start Orca to use a Codex worker")
    else:
        say("orca", "not installed (optional Codex transport)")

    # Native evidence tooling (optional: only used to capture screenshots)
    adb = which("adb") or which("adb.exe")
    if adb:
        _, adb_version = run([adb, "version"])
        status, devices = run([adb, "devices"])
        attached = 0
        if status == 0:
            attached = len([
                line for line in devices.splitlines()
                if line.strip() and not line.startswith("List of devices")
            ])
        say("adb", f"ok ({first_line(adb_version)}) — {attached} device(s)/emulator(s)")
    else:
        say("adb", "not installed (Android emulator/device screenshots unavailable)")

    if IS_MAC:
        xcrun = which("xcrun")
        if xcrun:
            status, booted = run([xcrun, "simctl", "list", "devices", "booted"])
            count = booted.count("(Booted)") if status == 0 else 0
            say("xcrun simctl", f"ok — {count} booted simulator(s)")
        else:
            say("xcrun simctl", "not found (install Xcode command line tools)")
    else:
        say("xcrun simctl", "macOS only (iOS simulator screenshots unavailable here)")

    # The skill's own files
    skill_dir = Path(__file__).resolve().parent.parent
    expected = [
        "scripts/validate-findings.mjs",
        "scripts/render-report.mjs",
        "scripts/new-audit.mjs",
        "scripts/run-codex-review.mjs",
        "scripts/resolve-codex-auth.mjs",
        "assets/report.css",
        "assets/report.js",
    ]
    missing = [relative for relative in expected if not (skill_dir / relative).is_file()]
    if missing:
        say("skill files", f"MISSING: {', '.join(missing)}")
    else:
        say("skill files", f"ok ({skill_dir})")

    # Helpers
    say("jq", "ok" if which("jq") else "not installed (optional; the scripts use Node/Python instead)")
    python = which("python3") or which("python")
    say("python", f"ok ({python})" if python else "MISSING (this preflight needs Python 3)")

    print()
    print("Browser MCP availability cannot be detected from a shell.")
    print("Try a browser tool in this session; if it fails, fall back to Lighthouse")
    print("or run the audit inside the devcontainer:")
    print("  .claude/skills/ui-audit-codex-review/devcontainer/README.md")
    return 0


if __name__ == "__main__":
    sys.exit(main())