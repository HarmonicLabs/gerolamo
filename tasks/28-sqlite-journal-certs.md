# 28-sqlite-journal-certs — SQLite shadow journal covers pool params and committee auth

> One slice = one branch = one PR.

**Status:** ready
**Size:** S
**Depends on:** none

## Task

In `sqlite` / `dual` ledger mode the before-image journal that `rollbackChainTo` undoes omits
`pool_params`, `pool_params_pending` and `gov_committee_auth`, so a forked pool registration/retirement
or committee hot-key authorisation survives the rollback in the SQLite shadow. Add the three tables to
the journaled set and create `pool_params_pending` before the journal triggers are installed (its DDL
currently runs lazily in `ensurePendingPoolParamsTable`, after `ensureLedgerJournal`).

## Asked vs inferred

- **Asked:** follow-up from slice 27 (the LMDB store is already exact; the shadow is not).
- **Inferred:** journaled tables are created by the trigger loop named `lj_<table>_v1_*`, so the three
  names are enough; no TRIGGER_VERSION bump is needed. `pool_relays` stays unjournaled on purpose.
- **Out of scope:** nonces and epoch params (derived, rewritten beside the diff; adding them to the
  journal/diff would fail the promotion before-image check — bug 126), pruning, LMDB.

## Acceptance

1. New test in `src/db/`: in sqlite mode, commit a block that registers a pool (writes `pool_params` and
   `pool_params_pending`) and a committee hot-key authorisation, then roll the chain back one block and
   assert the rows are absent again in both tables; the same block re-applied restores them.
2. `bun test ./src/db --timeout 30000` green; `bun test ./src/ledger --timeout 30000` green;
   `bun x tsc --noEmit -p tsconfig.json` clean; `harbor gate gerolamo` passes.

## Files

- **May create/modify:** `src/db/ledgerJournal.ts`, `src/db/leaderState.ts`, `src/db.ts`,
  `src/db/*.test.ts`, `tasks/28-sqlite-journal-certs.md`
- **Must not touch:** `src/config/{preprod,preview,mainnet,devnet}/`, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test ./src/db --timeout 30000`

## Loaded skills

- `gerolamo-node-orientation`: ledger store modes and rollback semantics

## Decisions for the human

- None blocking. This is shadow-state correctness; the mainnet producer runs `lmdb` with
  `ledgerSqlWrites: false`, so it does not gate minting.
