# 29-byron-utxo-spend — mainnet Byron tx spends an output missing from the UTxO set

> One slice = one branch = one PR.

**Status:** claimed
**Size:** M
**Depends on:** none

## Task

Fixed. The root cause was not the AVVM derivation (14,505 mainnet genesis outputs are keyed correctly,
verified against `ByronAddress.fromRedeemPublicKey`): `applyByronTxPayload` looked spent UTxOs up with a
raw `SELECT ... FROM utxo` on sqlite, which is empty when `ledgerSqlWrites` is off and the LMDB ledger
holds the state. The first mainnet tx (slot 3313) spends the AVVM output `a12a839c…:0`, so the lookup
missed it and the range pipeline retried forever. Fix: `loadSpentRows` (LMDB first, SQL fallback), the
same helper the Shelley path uses.

## Evidence

- Run: `bun src/index.ts start-gerolamo --network mainnet --port 3062 --db-path /media/bakon/data/cardano/replay-mainnet-20261205/mainnet.db --config /media/bakon/data/cardano/replay-mainnet-20261205/config.json`
  (current build `c5216f2`, LMDB, full validation, `indexProfile: light`, public bootstrap peers).
- Failure (repeated): `tx 6497b33b10fa2619c6efbd9f874ecd1c91badb10bf70850732aab45b90524d9e spends 1 input(s) not in the UTxO set: a12a839c25a01fa5d118167db5acdbd9e38172ae8f00e5ac0a4997ef792a2007:0`
  after 3,328 blocks applied (tip slot 3,305, epoch 0).
- Mainnet genesis is **all AVVM**: `byronGenesisUtxos` → 14,505 UTxOs, `avvm 14505`, `nonAvvmBalances 0`,
  `avvmDistr 14505`; the missing input is **not** in that set (verified by script over
  `src/config/mainnet/byron-genesis.json`), so the input is an output of an earlier Byron transaction.
- Preprod from genesis passes Byron (currently epoch 46), so this is mainnet-specific: early mainnet
  blocks carry redemption / multi-witness Byron transactions that preprod's Byron does not.
- Koios was rate-limited (429) at capture time, so the creating tx could not be cross-checked externally;
  the block and tx are in the replay's own chunk store up to slot ~3,300.

## Asked vs inferred

- **Asked:** G4 of `.hermes/plans/mainnet-block-production.md`.
- **Inferred:** the creating transaction was applied (the run applied 3,328 blocks before failing), so
  either its outputs were written under a non-canonical key (Byron tx ids hash the witnessed `TxAux`,
  not the body) or its output extraction skipped a tx type (e.g. redemption).
- **Out of scope:** Shelley+ rules, the genesis AVVM seed (already correct), the mempool.

## Acceptance

1. A unit test that applies the creating transaction (or a synthetic Byron tx with witnesses) and asserts
   its output ref is readable by the canonical Byron tx id, and that the subsequent spend resolves.
2. The mainnet replay passes slot 3,305 and the range that contains `6497b33b…` with `halted: null`.
3. `bun test ./src/consensus --timeout 30000` green; `bun x tsc --noEmit -p tsconfig.json` clean;
   `harbor gate gerolamo` passes.

## Files

- **May create/modify:** `src/consensus/byron/*`, `src/consensus/ConsensusOrchestratooor.ts`,
  `src/ledger/*`, `src/consensus/**/*.test.ts`, `tasks/29-byron-utxo-spend.md`
- **Must not touch:** `src/config/{preprod,preview,mainnet,devnet}/`, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test ./src/consensus/rules --timeout 30000`

## Decisions for the human

- None blocking. If the root cause turns out to be in Byron tx-id hashing, the fix must be applied to the
  output write path only (UTxO keying), never to the validation of tx ids.
