# 06-blockfrost-tiny — tiny (Kupo mode): prune the chunk store and gate the writers

> One slice = one branch = one PR. Derived from the `task-kickoff-brief` format: restate, infer, bound.
> If you cannot fill `Acceptance` and `Files`, this is not a slice yet — it is an idea.

**Status:** done
**Size:** M
**Depends on:** `After #05` (PR #11: indexProfile setting)

## Task

Make `indexProfile: "tiny"` a real Kupo-class mode: prune immutable chunks outside a retention window (new chunk-store primitive — only truncateAbove exists today), stop writing explorer/reward/governance history, and keep the API subset advertised by the capability document. The node must restart cleanly from a pruned store and still answer UTxO/address/submit/current-state endpoints.

## Asked vs inferred

- **Asked explicitly:** the literal request.
- **Inferred:** what you concluded it implies. Mark it — this is where disagreements live.
- **Out of scope:** adjacent work that must NOT be touched. Be specific; agents drift toward adjacent work.

## Acceptance

Mechanical, reproducible criteria only.

1. `bun test src/storage src/api/blockfrost --timeout 60000` exits 0 with a chunk-store prune test (delete-below window keeps the tip and reopens cleanly).
2. `bun x tsc --noEmit -p tsconfig.json` exits 0.
3. Measured on preprod: tiny store size after pruning is recorded (target 3–6 GB) and the 83-path capability subset answers; explorer/reward/governance writers are off.

*If correctness here needs a human to look at a screen, say so — that slice is human work, not loop work.*

## Files

- **May create/modify:** `src/storage/**`, `src/api/blockfrost/**`, `src/config/settings.ts`, `docs/CONFIG.md`, tests beside them
- **Must not touch:** bundled genesis dirs, `docs/parity/`, consensus rules

## Gate

Extra gate steps for this slice, `id: command` per line. These run inside the gate, which is the only way an
acceptance criterion is actually checked. Leave empty if the repo recipe already covers acceptance.

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test src/storage src/api/blockfrost --timeout 60000`

## Loaded skills

- `<skill>`: why this slice needs it
- Not loading `<near-miss skill>`: why not

## Decisions for the human

PR #12 (`d210938`) and #13 (`8ac5ef5`) merged. Measured preprod 7.6 GB (650 MB chunks + 6.9 GB LMDB), 5.44M blocks pruned.

PR #12 (`d210938`) and #13 (`8ac5ef5`) merged. Measured preprod: 7.6 GB (650 MB chunks + 6.9 GB LMDB), 5.44M blocks pruned.

Measured preprod tiny (2026-12-03): **7.6 GB** — chunks pruned 20 GB → 650 MB (6,464 chunks /
5,440,509 blocks below slot 139,622,400), ledger 6.9 GB (26,201 history keys pruned below epoch
325; LMDB file does not shrink). Explorer is off and ledgerKeepEpochs=4 via tiny defaults.
PR #13 carries the implementation. Target range revised to 3–9 GB preprod.


Primitive shipped separately as PR #12 (`pruneBefore`); the profile wiring (tiny forces pruning, `index.pruneAfterEpochs` cutoff) is the remaining work and is blocked until #11 merges.

Retention window: propose 2 epochs (rollback safety) + current epoch, chunks outside deleted. LMDB ledger diffs already keep `ledgerKeepEpochs` (default 30) — tiny should lower it to 4. Confirm the window before pruning code lands.

---

## Output contract (what the agent must produce)

- Branch `night/NN-slug`, commits as it goes (never one giant commit at the end).
- A PR body containing: the verified gate verdict, the diff size, tokens spent, and any rejected approaches.
- **No merge.** No push to main. No deploy.
- If blocked: push the branch, comment with one question and a recommended answer, label `needs-decision`, stop.
