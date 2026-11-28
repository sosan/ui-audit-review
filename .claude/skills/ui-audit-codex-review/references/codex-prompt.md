# Blind Codex review

Codex is the **second pair of eyes**, not a second pass by the same model. It
gets the target, the repo, the page list and an output file. It never sees our
findings, our screenshots, `findings/`, `report.*`, or anything else under
`audits/`.

If Codex cannot run, the report says so in one line. A Claude subagent may fill
the gap only if the report states plainly that it is **not** an independent
review.

## 1. Prepare

```bash
mkdir -p audits/<slug>/codex
cp .claude/skills/ui-audit-codex-review/references/codex-prompt.template.txt \
   audits/<slug>/codex/prompt.md
```

Fill every `<…>` placeholder from `audits/<slug>/scope.md`:

| Placeholder | Source |
|---|---|
| target, URLs | the user's phrasing and the routes under test |
| repo path, branch, commit | `git -C <repo> rev-parse --short HEAD` |
| page list with states | the scope inventory — the same list our evidence covers |
| `audits/` path | the absolute path of the audit directory |

Then check the prompt before sending it:

- No conclusion of ours, no severity, no `file:line` callout of ours.
- The page list matches what we actually audited — an independent review of a
  different surface is not a cross-check.
- The "do not read `audits/`" clause points at the real absolute path.

## 2. Run it

Use the transport-neutral launcher. It picks the transport, writes
`codex/review.md`, and records which one ran in `audit.json`:

```bash
node .claude/skills/ui-audit-codex-review/scripts/run-codex-review.mjs \
  audits/<slug> --transport auto --timeout 30
```

The timeout is in minutes and defaults to 30. A stalled CLI review is terminated
with an explicit error instead of blocking the audit indefinitely.

The manual commands below are what the launcher runs. Use them directly only to
debug a broken setup.

### A. Codex CLI (best: hard sandbox)

```bash
codex exec --sandbox read-only --cd <repo path> \
  -o audits/<slug>/codex/review.md \
  "$(cat audits/<slug>/codex/prompt.md)"
```

Check `codex --version` and `codex exec --help` first — flags change between
releases. If it needs auth: `codex login`, or `OPENAI_API_KEY` in the
environment.

### B. Orca worker with the Codex agent (no CLI needed)

Use this when the Codex CLI is not installed but Orca is running. Orca launches
a real Codex session in a supervised worker and wakes this session when it
finishes.

```bash
# Resolve the binary once: $ORCA_CLI_COMMAND, else orca-ide on Linux,
# else orca. Check `orca-ide orchestration worker-start --help` for flags.
orca-ide orchestration worker-start \
  --spec-file audits/<slug>/codex/prompt.md \
  --worktree current \
  --agent codex \
  --task-title "Independent UI audit — <site>" \
  --json
```

- `--spec-file` reads the file directly — no shell quoting, no prompt mangling.
- `--worktree current` audits the same source tree we audited. For **strict**
  blindness use a fresh worktree instead (`--worktree new-child --repo
  id:<repoId> --name <short-name>`): a new worktree has no `audits/` directory
  in it at all, so the clause in the prompt is enforced by the filesystem
  instead of by trust. It costs a setup run and a separate install of
  dependencies.
- Start the worker, then **end the turn**. Orca wakes this session with
  `worker_done` when the review is finished — do not poll.
- Read the result when it lands:

```bash
orca-ide orchestration worker-read --dispatch <dispatch_id> --source transcript --json
```

Save that output verbatim to `audits/<slug>/codex/review.md`. If the worker
stalled or asked a question, answer it with `orca-ide orchestration send --to
dispatch:<dispatch_id> --subject "<topic>" --body "<message>"` rather than
restarting it.

### C. Nothing available

Ask the user: install the CLI (`npm i -g @openai/codex`, then `codex login`),
start the Orca app so its Codex worker can be used, or proceed without an
independent review. Say plainly in the report which of these happened.

## 3. After it returns

- Keep its output verbatim. Do not summarise before reconciliation — the
  comparison is between findings, not between vibes.
- Normalise its severities to P0–P3 **only during reconciliation**, and keep its
  original severity in `codex.findings[].severity`.
- Map every Codex finding to a verdict: `both`, `claude-only`, `codex-only`,
  `rejected` (with a reason). Validation fails if any Codex finding is unmapped.
- Never let its confidence substitute for our verification. A P0/P1 still needs
  a source reference or a reproduction with evidence, exactly like ours.

## 4. What Codex is good and bad at

Worth knowing while reading its output, so you reconcile rather than rubber-stamp:

- **Good at**: code-level checks — hard-coded colours, missing `alt`, focus
  handling, bundle weight, repeated components, dead branches, unchecked states.
- **Good at**: noticing what the code *implies* (a button that never disables,
  a fetch with no error path).
- **Weaker at**: rendered contrast, actual focus order after a re-render,
  touch gestures, Core Web Vitals, and anything behind a login. Those are ours
  by construction — which is why the two reviews cover different ground.

So a Codex finding that needs a screenshot to confirm is normal, not suspicious.
A finding of ours that Codex cannot see from the source is also normal — the
blind spot runs both ways, and the report should say so.
