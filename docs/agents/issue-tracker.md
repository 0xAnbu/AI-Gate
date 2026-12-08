# Issue tracker: GitHub

Issues and specs for this repo live as GitHub issues in `0xAnbu/AI-Gate`. Use the `gh` CLI for all operations from inside the clone.

## Conventions

- **Create**: `gh issue create --title "..." --body-file <file>` (heredocs for multi-line bodies).
- **Read**: `gh issue view <n> --json number,title,body,labels,comments`.
- **List**: `gh issue list --state open --json number,title,labels --jq '[.[] | {number, title, labels: [.labels[].name]}]'`.
- **Sub-issue**: `gh issue edit <parent> --add-sub-issue <child>`.
- **Blocking (native dependencies)**: `gh issue create --blocked-by <n>,<n>`, or `gh issue edit <child> --add-blocked-by <blocker>`. A ticket is startable when every blocker is closed.
- **Count open blockers**: `gh api repos/0xAnbu/AI-Gate/issues/<n> --jq .issue_dependencies_summary.blocked_by` (0 = startable).
- **Comment**: `gh issue comment <n> --body "..."`.
- **Labels**: `gh issue edit <n> --add-label "..."` / `--remove-label "..."`.
- **Close**: `gh issue comment <n> --body "<why>"`, then `gh issue close <n>`.

## Pull requests as a triage surface

**PRs as a request surface: no.**

## When a skill says "publish to the issue tracker"

Create a GitHub issue. Specs get the `spec` label; tickets get `refactor` + `ready-for-agent`.

## Refactor campaign

The architectural refactor (React + FastAPI, Streamlit retired) is tracked as one spec issue plus vertical tickets. The mandate it derives from is `REFACTOR.md` in the parent directory of the clone; the spec issue is the in-repo authority and the ticket set is the checklist.
