# 26-past-horizon — Plutus PastHorizon: era-history time translation gate

> One slice = one branch = one PR. If you cannot fill `Acceptance` and `Files`, this is not a slice.

**Status:** claimed
**Size:** M
**Depends on:** none

## Task

Model the ledger's `TimeTranslationPastHorizon` in phase-2 evaluation: a transaction whose validity
bound falls outside the known era history must fail phase 1 (invalid transaction, collateral taken),
not be evaluated with a linearly extrapolated POSIX time.

## Asked vs inferred

- **Asked:** gate G1 of `.hermes/plans/mainnet-block-production.md`.
- **Inferred:** one translation must serve block replay, shadow and mempool; the HFC era history is the
  only source of era starts/ends.
- **Out of scope:** cost models, a new era-history query endpoint, mempool policy beyond the call.

## Acceptance

1. New fixture: a tx whose `invalid_hereafter` slot lies past the last known era end → `evaluatePhase2`
   reports the past-horizon failure and `checkBlockTxPhase2` rejects the block; the same tx with a bound
   inside the era history still evaluates.
2. `bun test ./src/consensus/rules --timeout 30000` green; `bun test ./src/consensus/plutus --timeout 30000` green.
3. `bun x tsc --noEmit -p tsconfig.json` clean; `harbor gate gerolamo` passes; commit records the outputs.

## Files

- **May modify:** `src/consensus/plutus/context.ts`, `src/consensus/rules/phase2.ts`,
  `src/consensus/rules/plutusEval.ts`, `src/consensus/workers/validationJob.ts`,
  `src/consensus/rules/*.test.ts`, `src/consensus/plutus/*.test.ts`
- **Must not touch:** `src/config/{preprod,preview,mainnet,devnet}/`, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test ./src/consensus/rules --timeout 30000`

## Evidence (fill at commit)

- commit:
- test output:
- gate digest:
