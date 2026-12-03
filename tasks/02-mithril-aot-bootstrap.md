# 02-mithril-aot-bootstrap — Run Mithril bootstrap from the AOT binary in the desktop app

> One slice = one branch = one PR. Derived from the `task-kickoff-brief` format: restate, infer, bound.
> If you cannot fill `Acceptance` and `Files`, this is not a slice yet — it is an idea.

**Status:** done
**Size:** S
**Depends on:** none

## Task

The desktop app already starts the node through the AOT sidecar; Mithril bootstrap still spawns `bun src/index.ts`. Make `buildMithrilSpawn` take the same AOT binary and config root, so a packaged app (no repo, no Bun on PATH) can run `mithril-bootstrap` end to end.

## Asked vs inferred

- **Asked explicitly:** packaged desktop hydration without a repo checkout.
- **Inferred:** `mithril-bootstrap` is a subcommand of the same binary, so the spawn plan only needs the binary + cwd.
- **Out of scope:** the Mithril download/verify engine, node consensus config, UI screens.

## Acceptance

1. `bun test --cwd desktop src/bun/spawnPlan.test.ts` exits 0 and includes an AOT `mithril-bootstrap` case: argv starts with the binary, cwd is the config root, missing root throws.
2. `bun run ui:typecheck` exits 0.
3. Behavioural: a spawned AOT binary with `mithril-bootstrap --skip-apply` starts and writes progress (manual smoke on .173, recorded in the PR).

## Files

- **May create/modify:** `desktop/src/bun/spawnPlan.ts`, `desktop/src/bun/spawnPlan.test.ts`, `desktop/src/bun/nodeService.ts`, `desktop/src/bun/mithrilService.ts`, `desktop/src/bun/aotNode.ts`
- **Must not touch:** `src/mithril/**`, CI, `src/config/`

## Gate

- `ui-types: bun run ui:typecheck`
- `ui-unit: bun test --cwd desktop src/bun/spawnPlan.test.ts`

## Loaded skills

- `gerolamo-node-orientation`: repo gates and where desktop sits
- Not loading `bun-aot-compilation`: build recipe already proven

## Decisions for the human

PR #9 merged (`0923ca0`).

PR #9 open (gate digest `ca9be9df35d62ad7`); operator merges. Packaged-app hydration remains a manual smoke.

---

## Output contract (what the agent must produce)

- Branch `night/NN-slug`, commits as it goes (never one giant commit at the end).
- A PR body containing: the verified gate verdict, the diff size, tokens spent, and any rejected approaches.
- **No merge.** No push to main. No deploy.
- If blocked: push the branch, comment with one question and a recommended answer, label `needs-decision`, stop.
