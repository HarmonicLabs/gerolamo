# Monitoring and alerting

`GET /metrics` (default `http://127.0.0.1:3030/metrics`) returns one JSON document; `GET /api/v0/blocks/latest` is the cheapest liveness check. No agent is shipped: poll `/metrics` (the `.180` host runs [`boundary-watch.py`] at 60 s and records a line per tick) and apply the thresholds below.

## Alert rules

| # | Alert | Field | Condition | Severity | Action |
|---|---|---|---|---|---|
| 1 | Node halted | `sync.halted` | not `null` | CRITICAL | Read the node log / `sync.haltReason`; a halted node applies no blocks and serves a stale tip. Restart after fixing the cause (see `docs/RUNBOOK_*.md`). |
| 2 | Tip lag | `peerTipSlot` - `tipSlot` (mainnet slot = 1 s) | > 300 slots (5 min) sustained 2 polls; note `peerTipSlot` is `null` when no peer reported a tip | WARN; escalates to CRITICAL > 3000 (50 min) | Check `peers.hot`: if 0, peer connectivity is the cause (`docs/RUNBOOK_*.md`). If hot > 0, check header validation failures in the log. |
| 3 | No hot peers | `peers.hot` | 0 for 2 polls | CRITICAL | Check `peers.cold`/`warm` and inbound/handshake logs; `hotKeys` empty means nothing is ChainSyncing. |
| 4 | Cold-only peer set | `peers.warm` | 0 while `peers.cold` > 0 sustained 10 polls | WARN | Diffusion behaviour: incoming peers never completed handshake/ChainSync. Check inbound log + topology. |
| 5 | Block-store mirror failures | `blockStore.mirrorFailures` | > 0 and rising between polls | WARN; CRITICAL if rising per block applied | Chunk-store tail could not be promoted (torn tail). Run `scripts/repair-store-tail.ts` (see `docs/RUNBOOK_MAINNET_CUTOVER.md`) and restart. |
| 6 | Chunk store stalled | `blockStore.immutableSlot` + `blockStore.volatileBlocks` | `volatileBlocks` grows > 1000 between polls while `immutableSlot` does not move | WARN | Same as 5: promotion is failing or no writes are landing. |
| 7 | Epoch-start nonce check | `nonceStartCheck.status` | not `ok` (or `null` before first bootstrap) | CRITICAL for `mismatch`; WARN for `skipped`/`null` | `mismatch` means the stored epoch-start nonce state disagreed with the replayed chain; evolver rebuilt from epoch-1 (log `Epoch N start state verified/mismatch`). Cross-check with a cardano-cli node (`cardano-cli query protocol-state`), see `docs/RUNBOOK_MAINNET_CUTOVER.md`. |
| 8 | KES expiry | `producer.kes.expiresAt` / `producer.kes.remaining` | < 30 days to `expiresAt`, or `remaining` < 10 periods; `producer.kes.health`/`counter` != `ok` | WARN; CRITICAL < 7 days | Rotate KES + opcert using `docs/RUNBOOK_KES_ROTATION.md` before expiry; opcert counter must increase. |
| 9 | Equivocation | `equivocations.total` or `equivocations.self` | > 0 | CRITICAL if `self` > 0 | Another valid header from a pool for a slot we already saw. `self` > 0 is our own double-forge: stop the producer and inspect logs immediately. |
| 10 | Mempool/re-validation trouble | `mempool` / `mempoolValidation` | error/rejection rate spike, or `halted` in validation | WARN | See `docs/RUNBOOK_PREPROD_NODE.md` tx-submission notes; check log for rule failures. |
| 11 | Relay not syncing (relay role) | `role` = `relay` and `sync.halted`/tip lag | same as 1/2 | WARN | Relay has no producer; read the log tail (`journalctl -u gerolamo-...`). |

`self` equivocation notes: `equivocations.tracked` is the number of headers compared over the recent window; `recent` lists up to a few pairs.

## Tip-lag math

Mainnet has 1 s slots, so slot difference = seconds behind the best peer (`peers.hot` set the peer tip). `epochProgress` / `targetEpoch` track the epoch boundary; on preprod (1 s slots too) the same rule applies. `epochNonce` is the current epoch nonce, and `nonceStartCheck` carries the stored/replayed etaV/etaC for the last bootstrap.

## Quick commands

```sh
curl -s http://127.0.0.1:3030/metrics | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d["sync"]["halted"], d["peers"], d["blockStore"]["mirrorFailures"], d["nonceStartCheck"]["status"], d["producer"]["kes"]["remaining"])'
journalctl -u gerolamo-producer-src -n 50 --no-pager -o cat   # or gerolamo-dryrun-src
```
