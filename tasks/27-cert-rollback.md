# 27-cert-rollback — Ledger rollback restores certificate, pool, DRep and governance state

> One slice = one branch = one PR.

**Status:** claimed
**Size:** S
**Depends on:** none

## Task

Prove, with a regression test, that a fork carrying stake/pool/DRep/governance certificates rolls back
to the exact pre-block ledger state on the LMDB store, including when the diff is reloaded from disk.
The audit for this slice found the LMDB `LedgerDiff` is already a generic before-image log and every
certificate writer goes through `LedgerStore.put/del/addU64`, so no production fix is needed; the
missing artefact was the proof. The genuine remaining defect is the SQLite shadow journal (slice 28).

## Asked vs inferred

- **Asked:** gate G2 of `.hermes/plans/mainnet-block-production.md`.
- **Inferred (confirmed by the audit):** the fix belongs at the write/diff layer, not per-rule.
- **Corrected:** "certificates survive rollback" is stale for the LMDB store; `docs/VALIDATION_STATUS.md`
  item 7 said otherwise and has been wrong since the diff was introduced. Do not add an inverse-operation
  list: the before-image is the inverse, and a second list would double the diff and fight promotion.
- **Out of scope:** nonces/epoch params (written beside the diff by design and recomputed on rollback),
  history pruning, the SQLite journal (slice 28).

## Acceptance

1. `src/ledger/certRollback.test.ts`: a block with a pool registration, stake registration + delegation,
   DRep registration, DRep delegation, governance proposal and a UTxO is committed over a promoted
   anchor, flushed, closed and reopened; the diff is reloaded from disk; `rollbackToSlot` drops it and
   every read is back to the pre-block state, `volatileCount()===0`, anchor unchanged, no `.diff` left;
   a different fork at the same slot re-applies cleanly.
2. `bun test ./src/ledger --timeout 30000` green; `bun test ./src/consensus/rules --timeout 30000` green;
   `bun x tsc --noEmit -p tsconfig.json` clean; `harbor gate gerolamo` passes.

## Files

- **May create/modify:** `src/ledger/certRollback.test.ts`, `tasks/27-cert-rollback.md`
- **Must not touch:** `src/ledger/LedgerStore.ts` (no production change needed),
  `src/config/{preprod,preview,mainnet,devnet}/`, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test ./src/ledger --timeout 30000`

## Evidence (fill at commit)

- commit: S2 on `night/26-past-horizon` (2026-12-05)
- test output: `bun test ./src/ledger` → **52 pass / 0 fail** (1 new, 22 expect calls); `bun test ./src/consensus/rules` → 265 pass / 0 fail; `bun x tsc --noEmit -p tsconfig.json` exit 0
- gate digest: `81f27d2bdd5dc5a3`
- note: after reopening a store, reads follow the selected tip — `selectTip` must be set before
  asserting; the diff file itself is loaded by `open()`.
