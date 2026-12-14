# Runbook: KES / operational certificate rotation (mainnet producer)

Current state (2026-12-14): opcert counter 28, period 1568 (then 1587 by 20:15Z), KES evolution 19 of 62,
remaining 43, expiresAt 2027-02-16T21:44:51Z (slotsPerKESPeriod 129600 on mainnet => ~36 h per evolution,
~64 days left). Rotate well before evolution reaches 62; the producer only checks the KES window at
startup/reload, not per slot (audit slice 7 G6), so an expired opcert wastes slots silently.

Prerequisites:
- the cold signing key (`cold.skey`) and the counter file (`cold.counter` from the guild layout) must NOT
  live on the hot producer permanently (the .180 keys dir has cold.vkey only; the Haskell BP's
  priv/pool/bakon holds cold.skey + cold.counter). Bring the cold key for the rotation only.
- a new KES key pair and the current KES period.

Procedure (cardano-cli):
1. Read the current KES period/evolution from the producer log or /metrics `producer.kes`
   ("opcert counter 28 period 1568, KES evolution 19" at startup).
2. Generate the new hot (KES) key pair:
     cardano-cli node key-gen-KES --verification-key-file hot.vkey --signing-key-file hot.skey
   (keep the old hot.skey until the new opcert is installed).
3. Issue the new operational certificate at the current or next KES period (>= the last period used):
     cardano-cli node issue-op-cert \
       --kes-verification-key-file hot.vkey \
       --cold-signing-key-file cold.skey \
       --operational-certificate-issue-counter-file cold.counter \
       --kes-period <currentPeriod> \
       --out-file op.cert
   `--kes-period` must be the period the node is currently in (a certificate for a past period is
   rejected; for a future period the node must wait until it). The counter in `cold.counter`
   increments (28 -> 29).
4. Verify the new op.cert (counter and KES period) before installing it on the producer.
5. Install on .180: replace /home/debian/gerolamo/keys/hot.skey, hot.vkey and op.cert (vrf.skey unchanged),
   owner debian, mode 600.
6. Restart: `sudo -n systemctl restart gerolamo-producer-src` (SIGINT flush can take >10 s; the unit's
   ExecStartPre guard refuses to start while the old process is still alive - wait for pgrep to clear
   or let systemd retry).
7. Verify: journal "Block producer: pool ccd49f72..., opcert counter 29 period <P>, KES evolution 0";
   /metrics producer.kes health ok, counter ok, expiresAt moved forward.
8. Remove the cold key material from the hot host after the rotation.

Rollback: an old opcert/hot key remains valid while its KES evolution is within 62 of its period -
keep the previous pair until the new one is confirmed live.

Reference: the July 2026 preprod rotation note in the repo history; cardano-cli `node issue-op-cert`.
