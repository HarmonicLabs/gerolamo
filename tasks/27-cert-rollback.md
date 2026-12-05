# 27-cert-rollback — Ledger rollback restores certificate, pool, DRep and governance state

> One slice = one branch = one PR. If you cannot fill `Acceptance` and `Files`, this is not a slice.

**Status:** claimed
**Size:** L
**Depends on:** none

## Task

Close the rollback gap: `LedgerStore.rollbackTo` drops per-block diffs, so every ledger write must be
captured by the diff it is reverted from. Certificates (stake registrations/delegations, pool
registrations/retirements, DRep registrations, governance proposals and deposits) currently survive a
rollback on a fork that carried them.

## Asked vs inferred

- **Asked:** gate G2 of `.hermes/plans/mainnet-block-production.md`.
- **Inferred:** the fix belongs at the write/diff layer, not per-rule; a fork test is the proof.
- **Out of scope:** changing the volatile window (k), snapshot import, reward math.

## Acceptance

1. New test: apply a block that registers a stake key, delegates it, registers a pool and a DRep and
   files a governance proposal; `rollbackTo` the anchor; assert every ledger table equals its pre-block
   snapshot (rows absent again, counters/deposits restored), byte-for-byte where the store exposes bytes.
2. A second test proves the same on a diff reloaded from disk (`diffs/<hash>.diff`), not only in memory.
3. `bun test ./src/ledger --timeout 30000` green; `bun test ./src/consensus/rules --timeout 30000` green;
   `bun x tsc --noEmit -p tsconfig.json` clean; `harbor gate gerolamo` passes.

## Files

- **May modify:** `src/ledger/LedgerDiff.ts`, `src/ledger/LedgerStore.ts`, `src/ledger/stakeStore.ts`,
  `src/ledger/utxoIndex.ts`, `src/ledger/nodeLedgerStore.ts`, `src/ledger/*.test.ts`
- **Must not touch:** `src/config/{preprod,preview,mainnet,devnet}/`, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test ./src/ledger --timeout 30000`

## Evidence (fill at commit)

- commit:
- test output:
- gate digest:
