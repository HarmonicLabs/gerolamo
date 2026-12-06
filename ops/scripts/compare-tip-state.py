#!/usr/bin/env python3
"""Compare Gerolamo's tip state with the Haskell cardano-node at the same slot.

Run it where cardano-cli and journalctl can see the node (e.g. bnode), pointing
--gerolamo at the Gerolamo API. Exit 0 only when slot, epoch and the UTxO count
at Gerolamo's exact slot agree.

    compare-tip-state.py --socket /opt/cardano/cnode/sockets/node0.socket \
        --gerolamo http://192.168.1.180:3030
"""
import argparse
import json
import subprocess
import sys
import time
import urllib.request


def sh(cmd: str) -> str:
    return subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=120).stdout


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--gerolamo", default="http://127.0.0.1:3030")
    ap.add_argument("--cardano-cli", default="cardano-cli")
    ap.add_argument("--socket", required=True)
    ap.add_argument("--network", default="mainnet")
    ap.add_argument("--journal-unit", default="cnode")
    ap.add_argument("--journal-lines", type=int, default=50000)
    ap.add_argument("--pool-stake", type=int, default=0, help="also compare per-pool stake for N pools (0 = off)")
    a = ap.parse_args()

    with urllib.request.urlopen(a.gerolamo + "/metrics", timeout=15) as r:
        m = json.load(r)
    # tipSlot and utxoCount are read separately by the handler: a block committing between the two
    # reads yields a tip one slot ahead of the count. Only compare a stable snapshot.
    for _ in range(6):
        time.sleep(0.25)
        with urllib.request.urlopen(a.gerolamo + "/metrics", timeout=15) as r2:
            m2 = json.load(r2)
        if m2["tipSlot"] == m["tipSlot"]:
            m = m2
            break
        m = m2
    g_slot, g_epoch, g_utxo = int(m["tipSlot"]), int(m["epoch"]), int(m["utxoCount"])

    tip = json.loads(sh(f"{a.cardano_cli} query tip --{a.network} --socket-path {a.socket}"))
    h_slot, h_epoch, h_hash = int(tip["slot"]), int(tip["epoch"]), tip["hash"]

    # cardano-node logs one leadership check per slot with the UTxO count of that slot:
    # compare Gerolamo's count with the Haskell node's count at the very same slot.
    # The check for slot N runs before slot N's block, so the state after Gerolamo's tip block
    # at slot S is the check logged for slot S+1.
    target_slot = g_slot + 1
    utxo_at = None
    for line in reversed(sh(f"journalctl -u {a.journal_unit} -n {a.journal_lines} --no-pager").splitlines()):
        i = line.find('{"chainDensity"')
        if i < 0 or "TraceStartLeadershipCheck" not in line:
            continue
        try:
            j = json.loads(line[i:])
        except ValueError:
            continue
        if int(j.get("slot", -1)) == target_slot:
            utxo_at = int(j["utxoSize"])
            break

    print(f"gerolamo  slot {g_slot}  epoch {g_epoch}  utxo {g_utxo:,}")
    print(f"haskell   slot {h_slot}  epoch {h_epoch}  hash {h_hash[:16]}…  (lag {h_slot - g_slot})")
    if utxo_at is None:
        print(f"utxo      no leadership-check line for slot {target_slot} (journal window too small)")
    else:
        print(f"utxo@slot {target_slot} (after {g_slot}'s block): haskell {utxo_at:,}  → {'match' if utxo_at == g_utxo else 'MISMATCH'}")

    ok = h_slot >= g_slot and h_epoch == g_epoch and utxo_at == g_utxo
    print("RESULT", "PASS" if ok else "FAIL")

    if a.pool_stake > 0:
        # Mapping verified empirically on mainnet: the Haskell node's stakeGo at epoch E equals
        # Gerolamo's active_stake for epoch E-1, exactly (per pool). stakeMark/stakeSet did not
        # match E-2/E-3, so only the go↔E-1 pair is asserted.
        pools = json.load(urllib.request.urlopen(a.gerolamo + "/api/v0/pools", timeout=30))
        checked = mismatched = skipped = 0
        for pid in pools:
            h = json.loads(sh(f"{a.cardano_cli} query stake-snapshot --{a.network} --socket-path {a.socket} --stake-pool-id {pid} --output-json"))
            vals = h.get("pools") or {}
            go = next(iter(vals.values()))["stakeGo"] if vals else None
            hist = json.load(urllib.request.urlopen(f"{a.gerolamo}/api/v0/pools/{pid}/history?count=4", timeout=30))
            prev = next((x for x in hist if int(x["epoch"]) == g_epoch - 1), None)
            if go is None or prev is None:
                skipped += 1
                continue
            if int(prev["active_stake"]) != int(go):
                mismatched += 1
                print(f"MISMATCH {pid}: gerolamo {prev['active_stake']} ≠ haskell stakeGo {go}")
            checked += 1
            if checked >= a.pool_stake:
                break
        print(f"pool stake: {checked} compared, {mismatched} mismatch, {skipped} skipped")
        ok = ok and checked > 0 and mismatched == 0
        print("RESULT", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
