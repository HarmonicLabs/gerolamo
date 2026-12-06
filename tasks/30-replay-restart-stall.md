# 30-replay-restart-stall — a replay store with a large volatile tail stalls on restart

> One slice = one branch = one PR.

**Status:** ready
**Size:** S
**Depends on:** none

## Task

Restarting the mainnet replay store after a long sync hangs: the node prints the block store line and then
spins at 100 % CPU for minutes before the ledger store opens, so the API never comes up. With a small
volatile tail the same store restarts in under a minute. Make the restart bounded and observable.

## Evidence

- Store `/media/bakon/data/cardano/replay-mainnet-20261205` (mainnet from-genesis, build `a7074f9`).
- Last start: `Block store …: 43 chunk(s), immutable tip slot 0, 77846 volatile block(s) (6.0 s)` at
  02:38:50, then no further log line; 4+ minutes at 100–112 % CPU, `rss ~1 GB`, API `:3062` down.
- Store state: `db/immutable` 43 chunks, `db/volatile` 78 files / 75 MB, `hash-index.bin` mtime 20:02 and
  `selected-tip.hex` 20:19 while the node had applied blocks until 02:18; ledger `diffs/` 2,160 files.
- Previous restarts with ~3–5 k volatile blocks completed in well under a minute (same config).
- A/B of `validation.workers 4→8` and `blockFetchBatch 32→128` could not be measured because of this stall;
  config was restored afterwards.

## Asked vs inferred

- **Asked:** optimize the soak; this is the first blocker found.
- **Inferred:** either the stale hash index is rebuilt over every chunk (CPU-bound, little I/O) or the
  volatile chain is re-verified block by block with no progress output. Add a phase log and a timing line
  before changing the algorithm.
- **Out of scope:** changing chunk format, the ledger diff layout, or the validation parallelisation.

## Acceptance

1. The same store restarts to a serving API in **< 60 s**, and the log names each startup phase with its
   duration (block store, hash index, volatile verification, ledger store).
2. `bun test ./src/storage --timeout 30000` green; `bun x tsc --noEmit -p tsconfig.json` clean;
   `harbor gate gerolamo` passes.

## Files

- **May create/modify:** `src/storage/*` (chunk store / hash index), `src/consensus/ConsensusOrchestratooor.ts`,
  `src/ledger/nodeLedgerStore.ts`, `tasks/30-replay-restart-stall.md`
- **Must not touch:** `src/config/{preprod,preview,mainnet,devnet}/`, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test ./src/storage --timeout 30000`
