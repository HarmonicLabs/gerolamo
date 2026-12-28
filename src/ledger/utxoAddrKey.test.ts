import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LedgerStore } from "./LedgerStore";
import { UtxoReads, UtxoWrites } from "./utxoStore";

const tmp: string[] = [];
afterAll(async () => { for (const d of tmp) await rm(d, { recursive: true, force: true }); });
async function scratch(): Promise<string> { const d = await mkdtemp(join(tmpdir(), "utxo-addr-")); tmp.push(d); return d; }

const ref = "aa".repeat(32) + ":0";

describe("utxo_addr with an address too long for an LMDB key", () => {
    test("long Byron-style address is indexed by hash and readable/removable", async () => {
        const dir = await scratch();
        const st = LedgerStore.open(dir);
        const w = new UtxoWrites(st), r = new UtxoReads(st);
        const long = "NvSB" + "A".repeat(5288); // 5292 chars, as found in the mainnet snapshot
        const rec = {
            utxo_ref: ref,
            tx_out: JSON.stringify({ address: long, amount: "1", assets: {} }),
            tx_hash: "aa".repeat(32),
            address: long,
            lovelace: "1",
            reference_script_hash: null,
            stake_key: null,
        };
        st.applyDirectSync(() => { w.put(rec); });
        expect(r.byAddress(long).length).toBe(1);
        expect(r.get(ref)?.address).toBe(long);
        st.applyDirectSync(() => { w.del([ref]); });
        expect(r.byAddress(long).length).toBe(0);
        st.close();
    });

    test("a short address keeps the legacy raw prefix (no migration for existing stores)", async () => {
        const dir = await scratch();
        const st = LedgerStore.open(dir);
        const w = new UtxoWrites(st), r = new UtxoReads(st);
        const addr = "addr_test1vz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzerspjrlsz";
        st.applyDirectSync(() => {
            w.put({ utxo_ref: ref, tx_out: JSON.stringify({ address: addr, amount: "2", assets: {} }), tx_hash: "aa".repeat(32), address: addr, lovelace: "2", reference_script_hash: null, stake_key: null });
        });
        expect(r.byAddress(addr).length).toBe(1);
        st.close();
    });
});
