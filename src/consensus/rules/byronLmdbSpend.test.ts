/**
 * A Byron spend must resolve against the ledger of record. On an LMDB-only store
 * (`ledgerSqlWrites: false`) the sqlite utxo table is empty, and the mainnet
 * from-genesis replay's first transaction — the redemption of an AVVM genesis
 * output at slot 3313 — used to throw "spends 1 input(s) not in the UTxO set".
 * applyByronTxPayload now reads through loadSpentRows (LMDB first, SQL fallback).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ByronAddress, MultiEraBlock } from "@harmoniclabs/cardano-ledger-ts";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { fromHex, toHex } from "@harmoniclabs/uint8array-utils";
import { getByronTxPayloads } from "../../utils/eraAccessors";
import { initSql } from "../../sql";
import { applyByronTxPayload, ensureInitialized } from "../../db";
import { configureLedgerStore, getLedgerStore, ledgerBeginBlock, ledgerCommitBlock, openNodeLedgerStore } from "../../ledger/nodeLedgerStore";
import { UtxoReads } from "../../ledger/utxoStore";

const fx = JSON.parse(readFileSync(join(import.meta.dir, "../__fixtures__/byron-mainnet-first-tx.json"), "utf8")) as { block: string };
const AVVM = "a12a839c25a01fa5d118167db5acdbd9e38172ae8f00e5ac0a4997ef792a2007:0";
const dir = mkdtempSync(join(tmpdir(), "gerolamo-byron-lmdb-"));
const cfg = JSON.parse(readFileSync(new URL("../../config/mainnet/config.json", import.meta.url), "utf8")) as any;
const cfgFile = (n: string) => new URL(`../../config/mainnet/${n}`, import.meta.url).pathname;

describe("a Byron spend against an LMDB-only ledger", () => {
    let st: NonNullable<ReturnType<typeof getLedgerStore>>;
    let aux: any, txId: string;

    beforeAll(async () => {
        const { setHardForkHistory } = await import("../hfc/hfcNode");
        const { setEpochNetwork } = await import("../../utils/epochFromSlotCalculations");
        setHardForkHistory(null);
        setEpochNetwork("mainnet");
        initSql(join(dir, "t.db"));
        await ensureInitialized();
        configureLedgerStore("lmdb");
        st = (await openNodeLedgerStore({
            dbPath: join(dir, "t.db"), ledgerDir: join(dir, "ledger"), ledgerStore: "lmdb", syncFromGenesis: true,
            networkMagic: cfg.networkMagic, byronGenesisFile: cfgFile("byron-genesis.json"), shelleyGenesisFile: cfgFile("shelley-genesis.json"),
            byronGenesisHash: cfg.byronGenesisHash, shelleyGenesisHash: cfg.shelleyGenesisHash,
        }, null))!;
        const block = MultiEraBlock.fromCbor(fromHex(fx.block));
        aux = getByronTxPayloads(block.block as any)[0];
        txId = toHex(blake2b_256(aux.tx.toCborBytes()));
    });

    afterAll(() => {
        getLedgerStore()?.close();
        configureLedgerStore("sqlite");
        rmSync(dir, { recursive: true, force: true });
    });

    test("the AVVM genesis output is in LMDB and the redemption spends it", async () => {
        const h = (n: number) => { const x = new Uint8Array(32); x[0] = n; x[1] = 0x9e; return x; };
        const reads = new UtxoReads(st);
        expect(reads.get(AVVM)).not.toBeNull();
        expect(ByronAddress.isValid(JSON.parse(reads.get(AVVM)!.tx_out).address)).toBe(true);
        ledgerBeginBlock(h(1), null, 3313);
        await applyByronTxPayload(aux, h(1), undefined, { slot: 3313, txIndex: 0, blockHeight: 1 });
        ledgerCommitBlock();
        expect(reads.get(AVVM)).toBeNull(); // spent against the LMDB ledger, not a silent SQL miss
        expect(reads.get(`${txId}:0`)).not.toBeNull(); // the redemption output landed under the real tx id
    });
});
