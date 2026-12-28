import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initSql, sql } from "./sql";
import { ensureInitialized, seedGenesisLedgerState, SNAPSHOT_UTXO_MARKER, seedGenesisUtxosIfMissing } from "./db";

// Bug 350: the Byron genesis output was re-seeded into a snapshot-imported ledger.
const dir = mkdtempSync(join(tmpdir(), "gerolamo-genesis-seed-"));
beforeAll(async () => { initSql(join(dir, "t.db")); await ensureInitialized(); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const genesis = [{ utxoRef: "4843cf2e582b2f9ce37600e5ab4cc678991f988f8780fed05407f9537f7712bd:0", txId: "4843cf2e582b2f9ce37600e5ab4cc678991f988f8780fed05407f9537f7712bd", address: "FHnt4NL7yPXvDWHa8bVs73UEUdJd64VxWXSFNqetECtYfTd9TtJguJ14Lu3feth", lovelace: 30_000_000_000_000_000n }];
const count = async () => Number((((await sql`SELECT COUNT(*) FROM utxo`.values()) as unknown[][])[0]![0]));

describe("seedGenesisUtxosIfMissing", () => {
    test("seeds nothing on a ledger whose UTxO set was imported from a snapshot", async () => {
        await sql`INSERT OR IGNORE INTO schema_migrations (name) VALUES (${SNAPSHOT_UTXO_MARKER})`;
        const r = await seedGenesisUtxosIfMissing(genesis);
        expect(r.inserted).toBe(0);
        expect(r.skipped).toContain("snapshot");
        expect(await count()).toBe(0);
    });
    test("seeds the genesis outputs of a from-genesis ledger", async () => {
        await sql`DELETE FROM schema_migrations WHERE name = ${SNAPSHOT_UTXO_MARKER}`;
        const r = await seedGenesisUtxosIfMissing(genesis);
        expect([r.inserted, r.skipped]).toEqual([1, undefined]);
        expect(await count()).toBe(1);
    });
    test("seeds Shelley extraConfig initial fund, pool, delegation and stake balance idempotently", async () => {
        const cred = "cc".repeat(28), pool = "aa".repeat(28), addr = "addr_test1" + "00".repeat(1);
        const g: any = {
            utxos: [{ utxo_ref: "ff".repeat(32) + ":0", tx_out: JSON.stringify({ address: addr, amount: "900000000", assets: {} }), tx_hash: "ff".repeat(32), address: addr, lovelace: "900000000", stake_key: cred }],
            pools: [{ poolId: pool, vrf: "bb".repeat(32), params: { pledge: "0", cost: "0", marginNum: "0", marginDen: "1", rewardAccount: "dd".repeat(28), owners: [] } }],
            accounts: [{ cred, pool, ptr: [0, 0, 0] }],
        };
        expect(await seedGenesisLedgerState(g)).toEqual({ utxos: 1, pools: 1, accounts: 1 });
        expect(await seedGenesisLedgerState(g)).toEqual({ utxos: 0, pools: 0, accounts: 0 });
        const bal = (await sql`SELECT lovelace FROM stake_balance WHERE stake_key = ${cred}`.values()) as unknown[][];
        expect(String(bal[0]![0])).toBe("900000000");
        expect(((await sql`SELECT pool_id FROM pool_params WHERE pool_id = ${pool}`.values()) as unknown[][]).length).toBe(1);
        expect(((await sql`SELECT cred_type FROM stake WHERE lower(hex(stake_credentials)) = ${cred}`.values()) as unknown[][]).length).toBe(1);
        expect(((await sql`SELECT pool_key_hash FROM delegations WHERE lower(hex(stake_credentials)) = ${cred}`.values()) as unknown[][]).length).toBe(1);
        expect(((await sql`SELECT stake_key FROM stake_pointers WHERE cert_ix = 0`.values()) as unknown[][]).length).toBe(1);
    });
});
