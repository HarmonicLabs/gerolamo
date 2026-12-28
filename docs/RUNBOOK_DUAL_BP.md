# Runbook: hot-standby dual block producer (fenced)

Two producers with the same keys, one able to publish, one fenced so its blocks never reach a peer.
Proven on the devnet (2026-12-14: fenced standby forged blocks 1499-1501 while the relay tip stayed
frozen, relay logged `keep-alive reply overdue (70 s without one)`; unfence + relay restart -> relay
adopted the standby's chain, tip 29,231 -> 29,532) and on preprod (2026-12-13: primary stopped, the
fenced standby forged block 5,525,814 at slot 141,514,936, then after unfence logged `our block at
slot ... is no longer on the chain (ghosted)` - the relay's chain carried a different block there).

## How the fence works

A node announces a block only on connections where it is the ChainSync **server** - the connections
its peers dialled **in** to it. Those packets leave the standby with source port = its N2N listening
port (3001). Its own outbound connections (sync) use ephemeral ports. So

    iptables -A OUTPUT -p tcp --sport 3001 -j DROP    # inside the standby's netns

cuts announcements and keeps sync. Requirements:
- the relays must dial the standby (topology `localRoots` on the relay side lists the standby);
- the standby's own topology points at the relay so it follows the chain;
- the fence applies to the standby only; both nodes share the same keys and the same chain.

When the fence is active the relay's keep-alive to the standby times out (~70 s) and it drops the
peer; after removing the fence the relay may need a restart to reconnect (`docker restart` in the
devnet test) - it then adopts the standby's chain if the standby is ahead.

## NOT safe for the Haskell cardano-node

cardano-node runs `InitiatorAndResponderDiffusionMode` and serves its chain on outbound connections
too (`duplexServing`), with ephemeral source ports - a `--sport 6420` rule does not stop blocks on
those connections, and blocking all egress kills its sync. For the first Gerolamo block the Haskell
BP must be **stopped** (`sudo systemctl stop cnode` on .110), not fenced. Its unit stays for
rollback (`systemctl start cnode`).

## Ouroboros fork rule note

Two producers with the same state sign the same slot deterministically (same VRF output, same body
if the mempools match). The fence protects against the non-identical case (different mempool views):
without it, two different blocks for one slot from one pool can both propagate (equivocation).

## Failover

1. Fence the standby (rule above); it keeps following the relay.
2. Stop/retire the primary (`systemctl stop` or the peer's connection); the chain stalls for the
   pool until the standby is unfenced.
3. Unfence the standby (`iptables -D OUTPUT -p tcp --sport 3001 -j DROP`); if the relay had dropped
   it, restart/reconnect the relay.
4. Watch the relay adopt the standby's chain and its tip advance.
5. Keep the primary fenced or stopped: never two unfenced producers with the same keys.

## State to keep

- The standby must have the same ledger/chain as the primary before unfencing (it follows the relay).
- KES/opcert: same opcert; nobody signs twice once the fence direction is respected.
- Producer state file (`producer-state.json`) tracks last forged slot; keep it on the active node.
