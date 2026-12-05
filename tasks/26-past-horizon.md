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
  `src/consensus/hfc/hfc.ts`, `src/consensus/hfc/HardForkHistory.ts`,
  `src/consensus/rules/blockRulesPure.ts`, `src/consensus/rules/blockRules.ts`,
  `src/consensus/workers/validationJob.ts`, `src/consensus/ConsensusOrchestratooor.ts`,
  `src/mempool/plutusJob.ts`, `src/mempool/ValidatingMempool.ts`,
  `src/consensus/plutus/phase2.test.ts`, `docs/VALIDATION_STATUS.md`
- **Must not touch:** `src/config/{preprod,preview,mainnet,devnet}/`, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test ./src/consensus/rules --timeout 30000`

## Evidence (fill at commit)

- commit: `S1` on `night/26-past-horizon` (2026-12-05)
- test output: `bun test ./src/consensus/plutus` → **251 pass / 0 fail** (5 new), `bun test ./src/consensus/rules` → **265 pass / 0 fail**, `bun test ./src/consensus/hfc` → **21 pass / 0 fail**; `bun x tsc --noEmit -p tsconfig.json` exit 0
- gate digest: `5893fca16ed08526` (harbor gate gerolamo)
- design note: `eraHistory` is data on the job (workers have no HFC singleton); the clock is the linear one whenever the history is absent or not ready, and `PastHorizonError` rides the existing collect path (`CollectErrors`), so no other error becomes a verdict.
