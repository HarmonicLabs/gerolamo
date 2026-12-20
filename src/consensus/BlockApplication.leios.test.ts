import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cbor, CborArray, CborBytes, CborUInt } from "@harmoniclabs/cbor";
import { Address, Credential, CredentialType, DijkstraEndorserBlock, DijkstraTx, DijkstraTxBody, DijkstraTxOut, DijkstraTxWitnessSet, DijkstraUTxO, PubKeyHash, Value } from "@harmoniclabs/cardano-ledger-ts";
import { fromHex } from "@harmoniclabs/uint8array-utils";
import { initSql, sql } from "../sql";
import { ensureInitialized, insertBlockVolatile, setStrictUtxoApply } from "../db";
import { applyBlock } from "./BlockApplication";
import { setExperimentalHardForks } from "./hfc/experimental";

const dir = mkdtempSync(join(tmpdir(), "gerolamo-leios-eb-"));
afterAll(() => { setExperimentalHardForks(false); rmSync(dir, { recursive: true, force: true }); });

const TXH = "11".repeat(32);
const addr = Address.testnet(new Credential({ type: CredentialType.KeyHash, hash: new PubKeyHash(fromHex("22".repeat(28))) })).toString();
const out = new DijkstraTxOut({ address: Address.fromString(addr), value: Value.lovelaces(9_800_000n) });
const inp = new DijkstraTxOut({ address: Address.fromString(addr), value: Value.lovelaces(10_000_000n) });
const body = new DijkstraTxBody({
    // input is not in the UTxO: ValidateNone must treat the missing consumed input as a no-op.
    inputs: [new DijkstraUTxO({ utxoRef: { id: TXH, index: 0 }, resolved: inp })],
    outputs: [out],
    fee: 200_000n,
});
const tx = new DijkstraTx({ body, witnesses: new DijkstraTxWitnessSet({ vkeyWitnesses: [] }) });
const eb = DijkstraEndorserBlock.fromTransactions([tx]);
const certBlock = (prevHash: Uint8Array) => ({
    header: { body: { slot: 259_272n, prevHash } },
    transactionBodies: [],
    invalidTransactions: [],
    leiosCertificate: { signers: new Uint8Array(1), signature: new Uint8Array(48) },
}) as any;

beforeAll(async () => {
    initSql(join(dir, "leios.db"));
    await ensureInitialized();
    setStrictUtxoApply(true);
    setExperimentalHardForks(true);
});

describe("Leios certified closure at a certifying ranking block", () => {
    test("applies the parent-announced EB's transactions without validation so its outputs enter the UTxO", async () => {
        const parentHash = "ab".repeat(32);
        // A real Dijkstra block fixture with the parent header's eb_references_announcement
        // patched to the synthetic EB's announcement (field 11 of the 12-field header body).
        const fixture = readFileSync(new URL("./__fixtures__/dijkstra/musashi_type8_dijkstra_block.hex", import.meta.url), "utf8");
        const raw = Cbor.parse(fromHex(fixture.replace(/\s+/g, ""))) as CborArray;
        const hdr = raw.array[0] as CborArray;
        const hdrBody = hdr.array[0] as CborArray;
        hdrBody.array[11] = new CborArray([new CborBytes(eb.hash), new CborUInt(BigInt(eb.size))]);
        const blockData = new Uint8Array([0x82, 8, ...Cbor.encode(raw)]);
        await insertBlockVolatile({
            slot: 259_245n, blockHash: parentHash, prevHash: "00".repeat(32), blockNo: 1,
            headerData: new Uint8Array([0]), blockData,
        });

        let seenRef: any = null;
        await applyBlock(certBlock(fromHex(parentHash)), 259_272n, fromHex("cd".repeat(32)), undefined, 2, {
            era: 8, epoch: 10,
            leios: { fetchTxs: (ref) => { seenRef = ref; return [tx]; } },
        });
        // The leios-fetch point is (announcing RB slot, EB announcement hash), not the parent block hash.
        expect(seenRef?.point?.slot).toBe(259_245);
        expect(seenRef?.point?.hash).toEqual(eb.hash);
        expect(seenRef?.point?.hash).not.toEqual(fromHex(parentHash));

        const txId = body.hash.toString();
        const rows = (await sql`SELECT utxo_ref, tx_hash FROM utxo WHERE utxo_ref = ${`${txId}:0`}`.values()) as unknown[][];
        expect(rows.length).toBe(1);
        expect(String(rows[0]![1])).toBe(txId);
    });

    test("a certifying block whose EB is missing fails instead of silently skipping the closure", async () => {
        await expect(applyBlock(certBlock(new Uint8Array(32).fill(9)), 259_273n, fromHex("ce".repeat(32)), undefined, 3, {
            era: 8, leios: { parentAnnouncement: { hash: eb.hash, size: eb.size } },
        })).rejects.toThrow(/endorser block .* unavailable/);
    });
});
