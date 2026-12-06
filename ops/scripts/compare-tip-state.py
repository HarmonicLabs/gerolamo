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
    a = ap.parse_args()

    with urllib.request.urlopen(a.gerolamo + "/metrics", timeout=15) as r:
        m = json.load(r)
    g_slot, g_epoch, g_utxo = int(m["tipSlot"]), int(m["epoch"]), int(m["utxoCount"])

    tip = json.loads(sh(f"{a.cardano_cli} query tip --{a.network} --socket-path {a.socket}"))
    h_slot, h_epoch, h_hash = int(tip["slot"]), int(tip["epoch"]), tip["hash"]

    # cardano-node logs one leadership check per slot with the UTxO count of that slot:
    # compare Gerolamo's count with the Haskell node's count at the very same slot.
    utxo_at = None
    for line in reversed(sh(f"journalctl -u {a.journal_unit} -n {a.journal_lines} --no-pager").splitlines()):
        i = line.find('{"chainDensity"')
        if i < 0 or "TraceStartLeadershipCheck" not in line:
            continue
        try:
            j = json.loads(line[i:])
        except ValueError:
            continue
        if int(j.get("slot", -1)) == g_slot:
            utxo_at = int(j["utxoSize"])
            break

    print(f"gerolamo  slot {g_slot}  epoch {g_epoch}  utxo {g_utxo:,}")
    print(f"haskell   slot {h_slot}  epoch {h_epoch}  hash {h_hash[:16]}…")
    if utxo_at is None:
        print(f"utxo      no leadership-check line for slot {g_slot} (journal window too small)")
    else:
        print(f"utxo@slot {g_slot}: haskell {utxo_at:,}  → {'match' if utxo_at == g_utxo else 'MISMATCH'}")

    ok = g_slot == h_slot and g_epoch == h_epoch and utxo_at == g_utxo
    print("RESULT", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
