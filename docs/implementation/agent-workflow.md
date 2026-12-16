# Bounded specialist workflow

Canonical roles are in [agents](../../.agents/README.md). Role defaults are not blanket write permission. Shared contracts, root configuration and architectural decisions remain under orchestrator control.

1. Read [AGENTS.md](../../AGENTS.md), the current session prompt and [handover](../handover/development-handover.md). Inspect actual files and Git state; record discrepancies. Load only relevant documentation modules.
2. Turn the authorised scope into small tasks with requirement IDs and acceptance. Reserve exact files or narrowly named modules, identify read-only files and forbid overlap. Record reservations in task messages or the current session report.
3. Delegate the role document, input documents, deliverable, prerequisites, allowed paths, prohibited edits and verification commands. Ask the specialist for a short plan before substantial modifications; the orchestrator reviews it without requiring routine owner approval.
4. Integrate shared contracts first. Run independent work concurrently only when dependencies and file ownership permit it. An agent encountering an unowned file requests reassignment from the orchestrator instead of editing it.
5. Specialists report changed paths, behaviour, actual checks, limitations and handover notes. QA reviews actual diffs and acceptance criteria independently; production changes require a separate bounded remediation assignment.
6. Orchestrator runs relevant integration checks and reconciles documentation. Do not claim unexecuted tests passed or a visual defect fixed without owner confirmation.
7. Update [task progress](task-breakdown.md), project status, known issues, development handover and [latest session report](../handover/latest-session-report.md). Provide precise owner checks, then stop. Do not start another session.

## Git review and owner publication

Record the initial branch, remote and working-tree state using read-only Git commands, and review the final diff before handover. Agents must not stage, commit, push, create branches or worktrees, rebase, merge, or discard changes. The owner exclusively handles publication. Finish with read-only inspection commands plus explicit `git add`, `git commit` and `git push` commands for the actual branch and remote. List intended session paths individually; exclude unrelated owner work, credentials, local environment files and generated output. If pre-existing and session edits share a file, explain the staging limitation rather than hiding it.

Use a short plain-English commit message derived from the completed work. Session identifiers, milestone labels, internal task IDs and conventional-commit prefixes are not permitted. The message should be understandable to a non-developer.

## Harness observed in S0

The active harness exposes runtime `spawn_agent` and messaging tools. These support bounded delegation by explicitly passing the canonical role path and assignment. Files under `agents/` do not automatically register executable agents. No native persistent role-registration API was exposed; the repository `.codex` directory was read-only. Do not invent configuration keys or model identifiers, and do not claim registration occurred.

If a later harness supports a documented registration mechanism and writable configuration, add thin wrappers referencing these canonical roles within the authorised assignment. Otherwise use runtime delegation. If native delegation is unavailable, open separate sessions, provide the same bounded assignment and role document, work sequentially or on reserved disjoint files, and return a patch/report for orchestrator review. Do not send the next development session to a worker before user authorisation.

## Restrictions that apply to every role

Only the project owner may operate the app in a browser. Agents must not open/control browsers, run Playwright/Puppeteer/Selenium, install browser binaries, configure automation, capture screenshots or perform automated visual checks. Agents may start servers, make HTTP requests, run unit/API/WebSocket tests, inspect database records and analyse owner-supplied screenshots. Review UI changes with owner-supplied evidence and distinguish implementation from acceptance.

Agents never stage, commit, push, create pull requests or publish repository changes; the owner performs those actions. Preserve unrelated files and credentials. Architecture changes require an updated descriptive [decision](../decisions/README.md) and authorisation if they change scope or an accepted material constraint.
