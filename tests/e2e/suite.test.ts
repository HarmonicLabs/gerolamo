/**
 * Gerolamo preprod e2e suite. Runs against a live node's HTTP API (default the preprod relay on
 * .190:3050); set E2E_URL to point elsewhere, E2E_SKIP=1 to skip. The funded cases need a preprod
 * signing key in E2E_SKEY_FILE and stay todo until it is provisioned.
 *
 *   bun test tests/e2e/suite.test.ts
 *   E2E_URL=http://192.168.1.190:3050 bun test tests/e2e/suite.test.ts
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Cbor, CborArray, CborBytes, CborMap, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { fromHex } from "@harmoniclabs/uint8array-utils";
import { addressBech32, encodeSignedTx, encodeTxBody, keyHash, loadSigningKey, signTxBody, txId } from "../../src/pool/operator";

const BASE = process.env.E2E_URL ?? "http://192.168.1.190:3050";
const SKIP = process.env.E2E_SKIP === "1";
const HAS_KEY = !!process.env.E2E_SKEY_FILE;

const get = async (path: string) => {
    const r = await fetch(BASE + path);
    const text = await r.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* plain text */ }
    return { status: r.status, body, text };
};
const submit = async (bytes: Uint8Array) => {
    const r = await fetch(BASE + "/txsubmit", { method: "POST", body: bytes });
    const text = await r.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* */ }
    return { status: r.status, body, text };
};

describe.skipIf(SKIP)("Gerolamo preprod e2e", () => {
    test("the node answers /metrics on preprod with a tip", async () => {
        const { status, body } = await get("/metrics");
        expect(status).toBe(200);
        expect(body.network).toBe("preprod");
        expect(Number(body.tipSlot)).toBeGreaterThan(0);
        expect(body.sync?.halted ?? null).toBeNull();
    });

    test("txsubmit: an empty body is refused", async () => {
        const { status } = await submit(new Uint8Array(0));
        expect(status).toBe(400);
    });

    test("txsubmit: bytes that are not a transaction are refused", async () => {
        const { status, text } = await submit(Uint8Array.from([0xde, 0xad, 0xbe, 0xef]));
        expect(status).toBe(400);
        expect(String(text).length).toBeGreaterThan(0);
    });

    test.skipIf(!process.env.E2E_TX_HEX)("txsubmit: a transaction with unknown inputs is refused, not accepted", async () => {
        // E2E_TX_HEX: a valid Conway tx whose UTxOs do not exist on preprod (the report's control
        // tx). The mempool must reject it on validation, never 202.
        const { status, text } = await submit(Uint8Array.from(Buffer.from(process.env.E2E_TX_HEX!, "hex")));
        expect(status).toBe(400);
        expect(text.toLowerCase()).not.toContain("accepted");
    });

    // Funded cases - need a preprod signing key (E2E_SKEY_FILE) and a funded address.
    test("ADA transfer: 202, included in a block, output visible on the address", async () => {
        const WALLET = process.env.E2E_SKEY_FILE ?? join(import.meta.dir, ".wallet", "payment.skey");
        const ADDR = process.env.E2E_ADDRESS ?? "addr_test1vr42w3yxl7vq6ct343caqhs0rm7u0v8cw873h7vx7raxcmc7pqvau";
        const key = loadSigningKey(WALLET, "PaymentSigningKeyShelley_ed25519");
        const addrBytes = Uint8Array.from([0x60, ...keyHash(key.vkey)]); // enterprise, testnet
        expect(addressBech32(addrBytes)).toBe(ADDR);
        const list = await get(`/api/v0/addresses/${ADDR}/utxos`);
        expect(list.status).toBe(200);
        const utxos: any[] = Array.isArray(list.body) ? list.body : [];
        const u = utxos.map((x) => ({ x, lov: BigInt(x.amount.find((a: any) => a.unit === "lovelace").quantity) })).sort((a, b) => (b.lov > a.lov ? 1 : -1))[0];
        expect(u).toBeDefined();
        expect(u!.lov).toBeGreaterThan(1_500_000n);
        const fee = 200_000n, out = (u!.lov - fee) / 2n;
        const body = encodeTxBody({
            inputs: [{ txHash: fromHex(u!.x.tx_hash), index: u!.x.output_index }],
            outputs: [{ address: addrBytes, lovelace: out }, { address: addrBytes, lovelace: u!.lov - out - fee }],
            fee, certificates: [],
        });
        const tx = encodeSignedTx(body, signTxBody(body, [key]));
        const r = await submit(tx);
        expect(r.status).toBe(202);
        const newId = Buffer.from(txId(body)).toString("hex");
        let seen: any = null;
        for (let i = 0; i < 40 && !seen; i++) {
            await new Promise((r) => setTimeout(r, 1500));
            const b = await get(`/api/v0/addresses/${ADDR}/utxos`);
            if (Array.isArray(b.body)) seen = b.body.find((x: any) => x.tx_hash === newId && x.output_index === 0);
        }
        expect(seen).not.toBeNull();
        expect(BigInt(seen.amount.find((a: any) => a.unit === "lovelace").quantity)).toBe(out);
    }, 90_000);
    test.todo("Plutus always-succeeds: phase-2 valid, included in a block");
    test.todo("Plutus always-fails: phase-2 invalid, collateral spent, not in chain, resubmission after inclusion refused");
    test("inline datum roundtrip: the datum is served back by /utxo", async () => {
        const WALLET = process.env.E2E_SKEY_FILE ?? join(import.meta.dir, ".wallet", "payment.skey");
        const ADDR = process.env.E2E_ADDRESS ?? "addr_test1vr42w3yxl7vq6ct343caqhs0rm7u0v8cw873h7vx7raxcmc7pqvau";
        const key = loadSigningKey(WALLET, "PaymentSigningKeyShelley_ed25519");
        const addrBytes = Uint8Array.from([0x60, ...keyHash(key.vkey)]);
        const list = await get(`/api/v0/addresses/${ADDR}/utxos`);
        const utxos: any[] = Array.isArray(list.body) ? list.body : [];
        const u = utxos.map((x) => ({ x, lov: BigInt(x.amount.find((a: any) => a.unit === "lovelace").quantity) })).sort((a, b) => (b.lov > a.lov ? 1 : -1))[0];
        expect(u).toBeDefined();
        const datumHex = "d87980"; // Conway constructor 0 []
        const fee = 200_000n, outVal = (u!.lov - fee) / 2n;
        const out0 = new CborMap([
            { k: new CborUInt(0n), v: new CborBytes(addrBytes) },
            { k: new CborUInt(1n), v: new CborUInt(outVal) },
            { k: new CborUInt(2n), v: new CborArray([new CborUInt(1n), new CborTag(24, new CborBytes(fromHex(datumHex)))]) }, // inline datum
        ]);
        const out1 = new CborArray([new CborBytes(addrBytes), new CborUInt(u!.lov - outVal - fee)]);
        const body = Cbor.encode(new CborMap([
            { k: new CborUInt(0n), v: new CborTag(258, new CborArray([new CborArray([new CborBytes(fromHex(u!.x.tx_hash)), new CborUInt(BigInt(u!.x.output_index))])])) },
            { k: new CborUInt(1n), v: new CborArray([out0, out1]) },
            { k: new CborUInt(2n), v: new CborUInt(fee) },
        ]));
        const tx = encodeSignedTx(body, signTxBody(body, [key]));
        const r = await submit(tx);
        if (r.status !== 202) console.log("INLINE_DATUM_REJECTED:", r.text);
        expect(r.status).toBe(202);
        const newId = Buffer.from(txId(body)).toString("hex");
        let seen: any = null;
        for (let i = 0; i < 40 && !seen; i++) {
            await new Promise((r) => setTimeout(r, 1500));
            const b = await get(`/api/v0/addresses/${ADDR}/utxos`);
            if (Array.isArray(b.body)) seen = b.body.find((x: any) => x.tx_hash === newId && x.output_index === 0);
        }
        expect(seen).not.toBeNull();
        expect(seen.inline_datum).not.toBeNull();
        expect(JSON.stringify(seen.inline_datum).toLowerCase()).toContain("d87980");
    }, 90_000);
    test("report datum triggers are refused at decode; the controls decode and fail later", async () => {
        const TRIGGERS = ["84a300d90102818258206c1838b4090a3cb7a667f2651b1e8c3d816d4c1d29133d56b23966a684092513181b0182a300581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe1011a000dbeb6028201d81844d802410182581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe11a000cf58a021a0002893da100d9010281825820adbccd3e446f4c6fc9d5b1bb4016f68b05ffd71e25683196f1667a91f29cf2f8584068f63a8169fd72836ec63916ca778f09a08fe777a6cf3b0d11548cb4a6a8a38686058fc92a3dc32f5d3a6a340108470e91e80e3d4ce438a05c97bbdee8086502f5f6", "84a300d90102818258206c1838b4090a3cb7a667f2651b1e8c3d816d4c1d29133d56b23966a684092513181e0182a300581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe1011a000dbeb6028201d818445f5fffff82581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe11a000cf58a021a0002893da100d9010281825820adbccd3e446f4c6fc9d5b1bb4016f68b05ffd71e25683196f1667a91f29cf2f858403b44a22cafd64b4cafb91f404f35997b258fc29fa364192b22c62ec83be878bca95076a9ce18626530ba02fb6e989bef77713acb6ea93af174275ac101109204f5f6"];
        const CONTROLS = ["84a300d90102818258208e6d8e088de08f829765869f86d8be52c9d784cea710a39aa123f980c1646b540a0182a300581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe1011a000dade0028201d81843c2410182581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe11a000cf5b6021a000288e5a100d9010281825820adbccd3e446f4c6fc9d5b1bb4016f68b05ffd71e25683196f1667a91f29cf2f858400be92fcdcef02edfa645785854676ab694919a24c48b040841e9a6b763c8314ef4edae7b965c3e5c4d210f81aa267de2de81261855424549df8154f459c4070df5f6", "84a300d901028182582019a28416cc2545e73abdc7232e188a303a1f1ad77e33b48ddc8ae7cb9b63862c18220182a300581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe1011a000dade0028201d818435f40ff82581d60767ba196a72b73dcbd10eee3df2890ceeb69aa25b0019c5c32599fe11a000cf58a021a00028911a100d9010281825820adbccd3e446f4c6fc9d5b1bb4016f68b05ffd71e25683196f1667a91f29cf2f85840522555b7c7dd131a3b0b746fcdf34c6b099dacf7ee735a26e65cb52f581a122075402acb8153b8dceeb648fa1ece263a3afff4c770f1abcb4312d4cf5e5c2909f5f6"];
        const post = (hex: string) => submit(Uint8Array.from(Buffer.from(hex, "hex")));
        for (const h of TRIGGERS) {
            const r = await post(h);
            expect(r.status).toBe(400);
            expect(r.text.toLowerCase()).toContain("undecodable"); // strictDatum: wide head / nested indefinite chunk
        }
        for (const h of CONTROLS) {
            const r = await post(h);
            expect(r.status).toBe(400);
            expect(r.text.toLowerCase()).not.toContain("undecodable"); // decoded; refused later (inputs not on preprod)
        }
    });
    test("duplicate submission of an accepted tx is not applied twice", async () => {
        const WALLET = process.env.E2E_SKEY_FILE ?? join(import.meta.dir, ".wallet", "payment.skey");
        const ADDR = process.env.E2E_ADDRESS ?? "addr_test1vr42w3yxl7vq6ct343caqhs0rm7u0v8cw873h7vx7raxcmc7pqvau";
        const key = loadSigningKey(WALLET, "PaymentSigningKeyShelley_ed25519");
        const addrBytes = Uint8Array.from([0x60, ...keyHash(key.vkey)]);
        await new Promise((r) => setTimeout(r, 3000)); // let the previous case's block and index settle
        const list = await get(`/api/v0/addresses/${ADDR}/utxos`);
        const utxos: any[] = Array.isArray(list.body) ? list.body : [];
        const u = utxos.map((x) => ({ x, lov: BigInt(x.amount.find((a: any) => a.unit === "lovelace").quantity) })).sort((a, b) => (b.lov > a.lov ? 1 : -1))[0];
        expect(u).toBeDefined();
        const fee = 200_000n, out = (u!.lov - fee) / 2n;
        const body = encodeTxBody({
            inputs: [{ txHash: fromHex(u!.x.tx_hash), index: u!.x.output_index }],
            outputs: [{ address: addrBytes, lovelace: out }, { address: addrBytes, lovelace: u!.lov - out - fee }],
            fee, certificates: [],
        });
        const tx = encodeSignedTx(body, signTxBody(body, [key]));
        const newId = Buffer.from(txId(body)).toString("hex");
        const first = await submit(tx);
        expect(first.status).toBe(202);
        const second = await submit(tx); // while in the mempool: idempotent (202) or refused (400), never a second admission
        expect([202, 400]).toContain(second.status);
        let count = 0;
        for (let i = 0; i < 40; i++) {
            await new Promise((r) => setTimeout(r, 1500));
            const b = await get(`/api/v0/addresses/${ADDR}/utxos`);
            if (Array.isArray(b.body)) count = b.body.filter((x: any) => x.tx_hash === newId && x.output_index === 0).length;
            if (count > 0) break;
        }
        expect(count).toBe(1); // output 0 only: the tx was applied once
        const after = await submit(tx); // after inclusion
        expect(after.status).toBe(400);
    }, 90_000);
});
