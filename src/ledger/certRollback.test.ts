import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LedgerStore } from "./LedgerStore";
import { StakeWrites } from "./stakeStore";
import { UtxoWrites, UtxoReads } from "./utxoStore";
import { GovWrites } from "./govStore";

const tmp: string[] = [];
afterAll(async () => { for (const d of tmp) await rm(d, { recursive: true, force: true }); });
const h = (n: number) => { const x = new Uint8Array(32); x[0] = n; return x; };
const cred = (n: number) => n.toString(16).padStart(2, "0").repeat(28);
const pool = (n: number) => (0xa0 + n).toString(16).repeat(28);
const ACTION = "11".repeat(32) + ":0";

describe("rollback restores certificate, pool, DRep and governance state", () => {
    test("a fork carrying registrations rolls back byte-exactly, including from a diff reloaded from disk", async () => {
        const dir = await mkdtemp(join(tmpdir(), "cert-rb-")); tmp.push(dir);
        const P = pool(1), C = cred(1), D = cred(2);

        {
            const st = LedgerStore.open(dir, { mapSize: 64 * 1024 * 1024 });
            await st.setAnchor({ slot: 0, hash: h(0) });
            const w = new StakeWrites(st);
            st.beginBlock(h(1), h(0), 10);
            w.initPots(5, 1_000_000n);
            st.commitBlock();
            await st.promoteDeep(0); // block 1 becomes the immutable anchor
            expect(st.anchor()?.slot).toBe(10);

            st.beginBlock(h(2), h(1), 20);
            const g = new GovWrites(st), u = new UtxoWrites(st);
            w.recordPoolRegistration(P, "aa".repeat(32), 20, { pledge: "1", cost: "340", marginNum: "1", marginDen: "100", rewardAccount: C, owners: [C] });
            w.registerStake(C);
            w.delegate(C, P);
            g.putDRep(D, { isScript: 0, deposit: "500000000", registeredSlot: 20, lastActiveEpoch: 0, expiryEpoch: null });
            g.putDRepDelegation(C, { type: 0, hash: D });
            g.putProposal({ actionId: ACTION, seq: 1, kind: "treasuryWithdrawals", prevActionId: null, deposit: "100000000", returnAccount: C, payload: "{}", proposedEpoch: 671, expiresEpoch: 672, status: "active", decidedEpoch: null });
            u.put({ utxo_ref: "22".repeat(32) + ":0", tx_out: "{}", tx_hash: "22".repeat(32), address: "addr1", lovelace: "1000", reference_script_hash: null, stake_key: C });
            st.commitBlock();
            await st.flushDiffs();
            st.close();
        }

        const st = LedgerStore.open(dir, { mapSize: 64 * 1024 * 1024 });
        const w = new StakeWrites(st), g = new GovWrites(st), u = new UtxoReads(st);
        st.selectTip(h(2)); // reads follow the selected tip; the diff itself came back from disk
        // the diff came back from disk, with the before-images of every certificate write
        expect(st.volatileCount()).toBe(1);
        expect(readdirSync(join(dir, "diffs")).filter((f) => f.endsWith(".diff")).length).toBe(1);
        expect(w.reads.isRegistered(C)).toBe(true);
        expect(w.reads.pool(P)).not.toBeNull();
        expect(g.reads.drep(D)).not.toBeNull();
        expect(g.reads.proposal(ACTION)).not.toBeNull();
        expect(u.count()).toBe(1);

        expect(st.rollbackToSlot(10).dropped).toBe(1);
        st.selectTip(h(1));
        expect(w.reads.isRegistered(C)).toBe(false);
        expect(w.reads.delegationOf(C)).toBeNull();
        expect(w.reads.pool(P)).toBeNull();
        expect(g.reads.drep(D)).toBeNull();
        expect(g.reads.drepDelegation(C)).toBeNull();
        expect(g.reads.proposal(ACTION)).toBeNull();
        expect(u.count()).toBe(0);
        expect(w.reads.pots()?.reserves).toBe(1_000_000n); // the promoted block is untouched
        expect(st.volatileCount()).toBe(0);
        expect(st.anchor()?.slot).toBe(10);
        expect(readdirSync(join(dir, "diffs")).filter((f) => f.endsWith(".diff")).length).toBe(0);

        // the same slot on a different fork starts clean; re-applying a certificate installs it once
        st.beginBlock(h(3), h(1), 20);
        w.registerStake(C);
        st.commitBlock();
        expect(w.reads.isRegistered(C)).toBe(true);
        expect(st.volatileCount()).toBe(1);
        st.close();
    });
});
