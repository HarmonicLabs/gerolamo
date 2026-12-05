# 04-preprod-genesis-soak-finish — Complete the from-genesis preprod replay on the AOT binary and record findings

> One slice = one branch = one PR. Derived from the `task-kickoff-brief` format: restate, infer, bound.
> If you cannot fill `Acceptance` and `Files`, this is not a slice yet — it is an idea.

**Status:** claimed
**Size:** M
**Depends on:** none

## Task

Finish the from-genesis preprod replay running on the AOT binary (ports 3036/3018, DB `/home/don/gerolamo/preprod-genesis-aot-20261202`) to the live tip, and publish what it found: halts, rule reports, the resource curve, and whether any further discrepancies like the maxValSize one appear.

**2026-12-05:** that AOT run stopped at explorer slot 83,038,782 with an empty logs dir and no halt record — the host process is gone, not failed. The G3 evidence run is now the current build (`night/26-past-horizon`, slices 26+27) from genesis at `/media/bakon/data/cardano/preprod-genesis-20261205` (LMDB, full validation, `indexProfile: light`); it resumed from its own tip after a restart (anchor 281,860 + 2,064 volatile diffs) and runs to the live tip.

## Asked vs inferred

- **Asked explicitly:** verify the whole chain from genesis and see what pops up.
- **Inferred:** this is an ops soak, not loop work; the loop must not start a multi-day replay unattended.
- **Out of scope:** fixing any new rule discrepancy found (separate slice with a fixture), changing the preprod deployment, wiping the main relay DB.

## Acceptance

1. The soak reaches the live tip with `halted: None` and `blocksApplied` consistent with the chain; the reading is pasted into the PR.
2. Any halt or rule report is written up with slot, block hash, rule name and the preserved failed-block file.
3. `docs/VALIDATION_STATUS.md` gains a dated paragraph with the run's verdict and open items; `harbor gate gerolamo` passes after the doc change.

## Files

- **May create/modify:** `docs/VALIDATION_STATUS.md`, `docs/RUNBOOK_PREPROD_NODE.md`
- **Must not touch:** `src/**`, CI, `src/config/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test ./src/consensus/rules --timeout 30000`

## Loaded skills

- `gerolamo-node-orientation`: live-state probes, store anchors, reporting rules
- `bun-aot-compilation`: the AOT binary and its config-root contract

## Decisions for the human

The soak is multi-day and lives on .173; the operator owns restarts and cleanup. Current run: AOT binary, ports 3036/3018, `halted: None`, tip 44.68M slot (epoch 107) at the last check — it must reach the live preprod tip (epoch 329) before this slice can produce its report.

---

## Output contract (what the agent must produce)

- Branch `night/NN-slug`, commits as it goes (never one giant commit at the end).
- A PR body containing: the verified gate verdict, the diff size, tokens spent, and any rejected approaches.
- **No merge.** No push to main. No deploy.
- If blocked: push the branch, comment with one question and a recommended answer, label `needs-decision`, stop.
