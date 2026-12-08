# Domain Docs

How the engineering skills consume this repo's domain documentation.

## Before exploring, read these

- **`docs/PROJECT_CONTEXT.md`** and **`docs/DECISIONS.md`**: authoritative vocabulary and accepted decisions. `DECISIONS.md` is this repo's ADR log; there is no `docs/adr/` directory.
- **`docs/POLICY.md`**: rule store, revisions and the meanings of the policy decisions (`ALLOW` / `BLOCK` / `ALERT` / `REVIEW`).
- **`GLOSSARY.md`** at the repo root if it exists; proceed silently if it does not.

## Vocabulary

Use the terms as defined in `docs/PROJECT_CONTEXT.md` and `docs/DECISIONS.md` in issue titles, specs, test names and commit messages. Do not drift to synonyms those documents avoid.

## ADR conflicts

If a proposal contradicts a decision recorded in `docs/DECISIONS.md`, surface it explicitly instead of silently overriding it.

## Refactor campaign

Architecture, layering and frontend/backend boundary decisions for the refactor live in the spec issue and in `docs/refactor/` once it exists.
