# 03-desktop-first-run-wizard — First-run wizard and one-click AOT start in the desktop UI

> One slice = one branch = one PR. Derived from the `task-kickoff-brief` format: restate, infer, bound.
> If you cannot fill `Acceptance` and `Files`, this is not a slice yet — it is an idea.

**Status:** done
**Size:** M
**Depends on:** none

## Task

A first-time mac/windows user opens the app and sees one path: pick a network (preprod default), pick a data folder (default `~/.gerolamo/<network>`), confirm ports, choose Mithril or genesis bootstrap, press Start. The wizard persists the instance, starts the node through the AOT sidecar, and shows progress and logs. No config file editing.

## Asked vs inferred

- **Asked explicitly:** friendly first-run configuration and one-click start.
- **Inferred:** this is the Electrobun app's job (the binary keeps a CLI wizard); the AOT sidecar is already in place.
- **Out of scope:** a native GUI inside the node binary, a second config format, mainnet defaults.

## Acceptance

1. `bun run ui:typecheck` exits 0.
2. `bun test --cwd desktop src` exits 0 with unit tests for the wizard's defaults and validation (network list, port range, data-dir required).
3. Behavioural (human screen check, mandatory): on Linux, first launch shows the wizard, Start writes a config and the node reaches `/health`; second launch skips the wizard.

## Files

- **May create/modify:** `desktop/src/mainview/**`, `desktop/src/shared/**`, `desktop/src/bun/nodeService.ts`
- **Must not touch:** `src/**` node consensus, CI, `src/config/`

## Gate

- `ui-types: bun run ui:typecheck`
- `ui-unit: bun test --cwd desktop src`

## Loaded skills

- `gerolamo-node-orientation`: desktop/preflight conventions
- Not loading `visual-verification-gate`: not installed in this profile; the human screen check stands in

## Decisions for the human

PR #10 merged (`48b3276`).

PR #10 open (gate digest `06805c903ba6507a`); operator merges. Criterion 3 (human screen check on Linux) is still open — needs a real window launch. Bootstrap default for first run: Mithril (fast) or genesis (slow, full validation)?

---

## Output contract (what the agent must produce)

- Branch `night/NN-slug`, commits as it goes (never one giant commit at the end).
- A PR body containing: the verified gate verdict, the diff size, tokens spent, and any rejected approaches.
- **No merge.** No push to main. No deploy.
- If blocked: push the branch, comment with one question and a recommended answer, label `needs-decision`, stop.
