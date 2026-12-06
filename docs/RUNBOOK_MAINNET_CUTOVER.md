# Runbook — mainnet cutover to Gerolamo as the producer

Prereqs: gates A (certified anchor), B (forward strict soak), C (`compare-tip-state.py` PASS),
D (a real leader slot exercised under `dryRun: true`) and E (this runbook, rehearsed on preprod).
Do not start until the Haskell BP's opcert counter and Gerolamo's are read out and equal.

## Keys (never both producers, never the cold key on the Gerolamo VM)

On the Gerolamo VM (`/home/debian/gerolamo/keys/`): `hot.skey` (KES), `vrf.skey`, `op.cert`,
`cold.vkey`. The cold signing key stays on bnode and is never needed to produce.

## Window

Pick a slot that is **not** in the pool's own leader schedule (check `producer.leaderSlots`).
Expected downtime is one restart plus peer reconnection: a few minutes.

## What actually runs today (verified 2026-12-06)

- bnode: the Haskell producer is `cnode.service` (`systemctl stop cnode`), socket
  `/opt/cardano/cnode/sockets/node0.socket`, `cardano-cli` at `/home/bnode/.cabal/bin/cardano-cli`.
- Gerolamo VM (`192.168.1.180`): the dry-run producer currently runs as
  `./gerolamo-aot start-gerolamo --network mainnet --config /home/debian/gerolamo/config-producer-dryrun.json`
  under a bare `bash -c` (no unit, no restart). Install `ops/systemd/gerolamo-producer.service` before
  cutover: it refuses to start while a `cardano-node` process exists, restarts on failure and sends
  SIGINT so the stores flush.
  ```
  sudo install -m 0644 ops/systemd/gerolamo-producer.service /etc/systemd/system/
  sudo systemctl daemon-reload
  cp config-producer-dryrun.json config-producer.json   # then set "dryRun": false
  ```

## Steps

1. Read the Haskell state and record it:
   ```
   cardano-cli query tip --mainnet --socket-path /opt/cardano/cnode/sockets/node0.socket
   ```
   Record slot, hash and the opcert counter (`cardano-cli query kes-period-info` or the pool
   counter file). Nothing below may start before both are written down.
2. Stop the Haskell producer and prove it is down:
   ```
   systemctl stop cnode && sleep 5
   pgrep -a cardano-node || echo "no cardano-node"
   ```
   The socket must disappear (`ls /opt/cardano/cnode/sockets/`). Do not start Gerolamo while a
   `cardano-node` process exists.
3. Start Gerolamo with the same KES/VRF/opcert and `producer.dryRun: false`, on the existing
   synced store. Verify, in order:
   - `role: producer`, `network: mainnet`, magic 764824073;
   - the ledger tip is within k of the recorded Haskell tip and advances;
   - `producer.opcert.counter` equals the recorded counter, KES evolution matches the current
     period, `kes.health: ok`;
   - 3 hot peers, `sync.halted: null`, `bodyValidation/scriptValidation: strict`.
4. Watch one full epoch or until the pool's next leader slot, whichever comes first. A forged
   block must be seen as canonical (`producer.outcomes`), not ghosted or stolen.
5. Rollback (any anomaly): stop Gerolamo, confirm its process is gone, restart cnode, wait for the
   socket and the tip, and let it resume. The Gerolamo store is kept; do not delete it. Never
   restart the Haskell producer while Gerolamo is running.

## Guards and monitoring

- Double-forge guard: a shell check in the start script that refuses to start Gerolamo when
  `pgrep cardano-node` matches, and a note in the Haskell unit that it must not run while the
  Gerolamo producer is up. The opcert counter must never be advanced by two processes.
- Alerts: `sync.halted`, `producer.lastError`, missed/ghosted outcomes, KES evolution, hot peer
  count, block store growth, `compare-tip-state.py` daily.
- KES rotation stays on the kes-agent path; the counter in `op.cert` is the one thing that must
  match the chain.

## Post-cutover

After one clean epoch (no invalid block, no missed slot except the pool's own schedule), declare
the cutover stable. Keep the Haskell DB intact for two epochs; keep the Gerolamo producer log and
the outcome list for the first epoch as the evidence bundle.
