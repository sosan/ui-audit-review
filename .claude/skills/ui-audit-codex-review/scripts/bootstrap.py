#!/usr/bin/env python3
"""Install the UI audit toolchain on Linux, macOS or Windows.

Usage:
    python scripts/bootstrap.py --dry-run
    python scripts/bootstrap.py --yes

The default is interactive. Use --yes only when the host is ready for package
installation. The script is safe to re-run and never prints credential values.
"""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path


def which(name: str) -> str | None:
    return shutil.which(name)


def show(command: list[str]) -> None:
    print("  " + " ".join(command))


def run(command: list[str], dry_run: bool) -> None:
    show(command)
    if dry_run:
        return
    result = subprocess.run(command, check=False)
    if result.returncode != 0:
        raise SystemExit(f"Command failed ({result.returncode}): {command[0]}")


def confirm() -> bool:
    if not sys.stdin.isatty():
        print("Non-interactive shell: pass --yes to install packages.")
        return False
    answer = input("Continue with package installation? [y/N] ").strip().lower()
    return answer in {"y", "yes"}


def linux_commands() -> list[list[str]]:
    if not which("apt-get"):
        print("No apt-get found; install Chromium, ChromeDriver and system fonts manually.")
        return []
    prefix = [] if hasattr(os, "geteuid") and os.geteuid() == 0 else ["sudo"]
    return [
        prefix + ["apt-get", "update"],
        prefix + [
            "apt-get", "install", "-y", "--no-install-recommends",
            "chromium", "chromium-driver", "ca-certificates", "curl", "git",
            "jq", "python3", "fonts-liberation", "fonts-noto-color-emoji",
        ],
    ]


def mac_commands() -> list[list[str]]:
    if not which("brew"):
        print("Homebrew is missing; install it from https://brew.sh, then rerun.")
        return []
    return [
        ["brew", "install", "--cask", "google-chrome"],
        ["brew", "install", "chromedriver"],
    ]


def windows_commands() -> list[list[str]]:
    if not which("winget"):
        print("winget is missing; install Chrome manually or use the devcontainer.")
        return []
    return [[
        "winget", "install", "--id", "Google.Chrome",
        "--accept-source-agreements", "--accept-package-agreements",
    ]]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--yes", action="store_true", help="install without asking")
    parser.add_argument("--dry-run", action="store_true", help="print commands without running them")
    args = parser.parse_args()

    system = platform.system()
    print(f"== Installing audit toolchain ({system}) ==")

    if not args.dry_run and not args.yes and not confirm():
        return 1

    if system == "Linux":
        commands = linux_commands()
    elif system == "Darwin":
        commands = mac_commands()
    elif system == "Windows":
        commands = windows_commands()
    else:
        print(f"Unsupported platform: {system}. Use the devcontainer.")
        commands = []

    for command in commands:
        run(command, args.dry_run)

    npm = which("npm") or which("npm.cmd")
    if npm:
        run([npm, "install", "-g", "lighthouse", "@axe-core/cli", "@openai/codex"], args.dry_run)
    else:
        print("npm is missing; install Node 20+ first, then rerun this script.")

    print("\nDone. Next steps:")
    print("  1. Set CHROME_PATH if Chrome is not on PATH.")
    print("  2. Authenticate Codex with `codex login` or the devcontainer credential flow.")
    print("  3. Add Chrome MCP: claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest --headless --isolated")
    return 0


if __name__ == "__main__":
    sys.exit(main())