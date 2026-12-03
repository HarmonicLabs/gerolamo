# 09-archive — Archive profile: no report-history pruning

**Status:** needs-attention
**Size:** S
**Depends on:** `After #05`

## Task

Make archive db-sync depth: explorer on and report history never pruned
(`indexProfileDefaults("archive") -> { ledgerKeepEpochs: 10000 }`), so reward/delegation/
governance history stays queryable at any epoch.

## Acceptance

1. `bun test src/config/indexProfileDefaults.test.ts` exits 0 with the archive case.
2. `docs/CONFIG.md` documents the archive retention; `harbor gate gerolamo` passes.
3. No measured archive store yet: the slice records that gap explicitly.

## Files

- **May create/modify:** `src/config/settings.ts`, `docs/CONFIG.md`, docs/plan, tests
- **Must not touch:** bundled genesis dirs, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test src/config/indexProfileDefaults.test.ts --timeout 30000`

## Decisions for the human

PR #15 merged (`658d2f8`). Code complete; archive store still unmeasured — acceptance asks for a backfill run before done.

PR #15 open. Archive measurement needs a full-history backfill run; the queue will not claim done
without it.
