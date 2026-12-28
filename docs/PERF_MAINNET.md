# Mainnet performance — Gerolamo vs cardano-node

Measured 2026-12-09, both nodes at epoch 672, tip ~205,231,000, sync 100 %.
Same host class (Proxmox KVM, `cpu: host`), same chain, no mempool traffic.

## At tip

| Metric | Gerolamo `.180` | cardano-node `.110` |
|---|---|---|
| CPU (30 s average, `/proc` ticks) | **14.2 % of one core** | **0.9 % of one core** |
| RSS | **10.05 GB** | **9.36 GB** |
| Chain DB on disk | **237 GB** (block store 221 G, LMDB ledger 16 G) | **230 GB** |
| Block store | 9,484 chunk files + SQLite primary | immutable/volatile block files |
| Ledger | LMDB, 2,160 volatile diffs (38.8 MB), 10,756,722 UTxOs | own ledger DB |
| Validation | strict headers/body/scripts + phase-2, all eras | reference implementation |
| Peers | 3 hot / 6 warm / 19 cold | configured topology |
| Serving | HTTP API (blocks, UTxO, Blockfrost surface) | n2c socket only |

## Start / restart

| | Gerolamo | cardano-node |
|---|---|---|
| Cold start to serving | **~100 s** (block store 221 G opened, LMDB diffs replayed) | **~3 h** — validates all 9,498 immutable chunks (measured twice) |
| Behaviour on restart | resumes from persisted diffs, no chain re-validation | full chunk-validation pass every start |

## Interpretation

- **RAM is equivalent** (10.1 vs 9.4 GB): neither implementation is a memory hog at tip.
- **CPU is the trade**: Gerolamo validates every header/body and runs the API and peer stack on ~0.14 of a core, cardano-node idles at ~0.01 of a core when not serving. Both are far below one core and negligible on an 8-core VM.
- **The operational win is restart time**: ~100 s vs ~3 h. That matters for cutovers, upgrades and anything that stops the producer — the Haskell node's validation pass is also why a rollback to it costs ~3 h.
- **Disk is equivalent** (237 vs 230 GB), and Gerolamo's ledger is only 16 GB of it.

## Caveats

- Single 30 s sample per node, no averaging over hours; CPU at tip will vary with peer churn and block density.
- Gerolamo's RSS includes its HTTP API and index profile (`light`); cardano-node's does not serve an API.
- Per-block validation cost cannot be read from these numbers at 1 block / 20 s; the replay profile (separate run) showed ~1.9 ms body validation and ~0.5 ms insert per block.
- cardano-node had just finished a validation pass, so its caches were warm; a cold start's CPU profile is different.
