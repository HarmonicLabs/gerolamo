import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Cbor, CborArray, CborBytes, CborMap, CborSimple, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { fromHex, toHex } from "@harmoniclabs/uint8array-utils";
import { sign as edSign } from "node:crypto";
import { decodePqBlockView } from "../consensus/pqBlock";
import { collectShelleyWitnesses } from "../consensus/rules/witnesses";
import { runWitnessVerifyJob } from "../consensus/workers/witnessJob";
import { runBlockWitnessJob } from "../consensus/workers/validationJob";
import { CIP_ALG_ID, LOCAL_ALG_ID, OBJ_KIND } from "./alg";
import { encodeObject } from "./object";
import { mlDsa44 } from "./schemes/ml_dsa";

const blocks = JSON.parse(readFileSync(new URL("./__vectors__/quantum-dingo/blocks.json", import.meta.url), "utf8")) as {
    blocks: Array<{ blockNo: number; slot: number; hashHex: string; blockHex: string }>;
};
const headers = JSON.parse(readFileSync(new URL("./__vectors__/quantum-dingo/headers.json", import.meta.url), "utf8")) as {
    headers: Array<{ blockNo: number; slot: number; headerHex: string }>;
};
const hex = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));
const CFG = { kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512 } as const;
const fill = (n: number, v: number) => new Uint8Array(n).fill(v);

describe("Quantum Dingo PQ block view (D2)", () => {
    test("real empty blocks: view, body bytes and block_body_hash match the header", () => {
        for (const b of blocks.blocks) {
            const view = decodePqBlockView(hex(b.blockHex), CFG);
            expect(view.era).toBe(8);
            expect(view.block.transactionBodies.length).toBe(0);
            expect(view.block.leiosCertificate).toBeNull();
            expect(view.block.perasCertificate).toBeNull();
            expect(Number(view.block.header.body.blockNumber)).toBe(b.blockNo);
            expect(Number(view.block.header.body.slot)).toBe(b.slot);
            expect(view.block.header.body.blockBodySize).toBe(view.block.blockBodyBytes.length);
            expect(toHex(view.block.computeBlockBodyHash())).toBe(toHex(view.block.header.body.blockBodyHash));
        }
    });

    const bodyMapCbor = Cbor.encode(new CborMap([
        { k: new CborUInt(0n), v: new CborArray([]) },
        { k: new CborUInt(1n), v: new CborArray([]) },
        { k: new CborUInt(2n), v: new CborUInt(0n) },
    ]));
    const bodyHash = new Uint8Array(blake2b_256(bodyMapCbor));

    function pqBlockWithWitness(setTagged = false, ed25519 = false) {
        const seed = fill(32, 0x11);
        const vkeyObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, mlDsa44.publicKey(seed));
        const sigObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.SIGNATURE, mlDsa44.sign(seed, bodyHash));
        let vk: Uint8Array, sk: Uint8Array;
        if (ed25519) {
            const { publicKey, privateKey } = require("node:crypto").generateKeyPairSync("ed25519");
            vk = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
            sk = edSign(null, bodyHash, privateKey).subarray(0, 64);
        } else {
            vk = vkeyObj; sk = sigObj;
        }
        const pair = new CborArray([new CborBytes(vk), new CborBytes(sk)]);
        const set = setTagged ? new CborTag(258, new CborArray([pair])) : new CborArray([pair]);
        const wits = Cbor.encode(new CborMap([{ k: new CborUInt(0n), v: set }]));
        const tx = new CborArray([Cbor.parse(bodyMapCbor), Cbor.parse(wits), new CborSimple(null), new CborSimple(true)]);
        const blockBody = new CborArray([new CborArray([tx]), new CborSimple(null), new CborSimple(null)]);
        // real devnet header (block 0, compact opcert form) + synthetic body
        const blockCbor = Cbor.encode(new CborArray([new CborUInt(8n), new CborArray([Cbor.parse(hex(headers.headers[0]!.headerHex)), blockBody])]));
        return { blockCbor, vkeyObj, sigObj, vkey: vk, sig: sk };
    }

    test("synthetic block with a CIP-0206 (ML-DSA-44) vkey witness: view, collect, verify", () => {
        for (const tagged of [false, true]) {
            const { blockCbor, vkeyObj, sigObj } = pqBlockWithWitness(tagged);
            const view = decodePqBlockView(blockCbor, CFG);
            expect(view.block.transactionBodies.length).toBe(1);
            const wits = view.block.transactionWitnessSets as any[];
            expect(wits[0].vkeyWitnesses.length).toBe(1);
            expect(toHex(wits[0].vkeyWitnesses[0].vkey)).toBe(toHex(vkeyObj));

            const c = collectShelleyWitnesses(bodyHash, wits[0], true);
            expect(c.problems).toEqual([]);
            expect(c.items.length).toBe(1);
            expect(c.proves).toEqual([{ kind: "key", hash: toHex(blake2b_224(vkeyObj)) }]);
            expect(toHex(c.items[0]!.publicKey)).toBe(toHex(vkeyObj));
            expect(toHex(c.items[0]!.signature)).toBe(toHex(sigObj));

            const ok = runWitnessVerifyJob({ kind: "witnesses", items: c.items }).ok;
            expect(ok).toEqual([true]);
            const badSig = Uint8Array.from(c.items[0]!.signature); badSig[badSig.length - 1] ^= 0xff;
            expect(runWitnessVerifyJob({ kind: "witnesses", items: [{ ...c.items[0]!, signature: badSig }] }).ok).toEqual([false]);
            expect(runWitnessVerifyJob({ kind: "witnesses", items: [{ ...c.items[0]!, message: new Uint8Array(bodyHash).fill(0) }] }).ok).toEqual([false]);

            // the block witness job decodes + verifies the same block with the PQ flag
            const bj = runBlockWitnessJob({ kind: "blockWitnesses", block: blockCbor, pq: { kesAlgId: CFG.kesAlgId } });
            expect(bj).toEqual({ ok: [true], count: 1 });
        }
    });

    test("gate on rejects ed25519 and bootstrap witnesses; gate off keeps ed25519", () => {
        const { blockCbor, vkey, sig } = pqBlockWithWitness(false, true);
        const view = decodePqBlockView(blockCbor, CFG);
        const wits = view.block.transactionWitnessSets as any[];
        const c = collectShelleyWitnesses(bodyHash, wits[0], true);
        expect(c.items.length).toBe(0);
        expect(c.problems.length).toBe(1);
        expect(c.problems[0]).toMatch(/not a post-quantum object/);

        // classical path unchanged: ed25519 witness verifies
        const cOff = collectShelleyWitnesses(bodyHash, wits[0], false);
        expect(cOff.problems).toEqual([]);
        expect(cOff.items.length).toBe(1);
        expect(runWitnessVerifyJob({ kind: "witnesses", items: cOff.items }).ok).toEqual([true]);

        const boot = { vkeyWitnesses: [], bootstrapWitnesses: [{ pubKey: fill(32, 1), signature: fill(64, 2), chainCode: fill(32, 3) }] };
        const cOn = collectShelleyWitnesses(bodyHash, boot, true);
        expect(cOn.items.length).toBe(0);
        expect(cOn.problems.some((p) => /bootstrap witness rejected/.test(p))).toBe(true);
        expect(toHex(vkey)).toBe(toHex(Buffer.from(vkey)));
        expect(sig.length).toBe(64);
    });
    test("nasty transaction (key 23) with PQ witnesses decodes and keeps the real body hash", () => {
        const seed = fill(32, 0x22);
        const vkeyObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, mlDsa44.publicKey(seed));
        const sigObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.SIGNATURE, mlDsa44.sign(seed, bodyHash));
        const pair = new CborArray([new CborBytes(vkeyObj), new CborBytes(sigObj)]);
        const wits = Cbor.encode(new CborMap([{ k: new CborUInt(0n), v: new CborTag(258, new CborArray([pair])) }]));
        const subBody = new CborMap([
            { k: new CborUInt(0n), v: new CborArray([]) },
            { k: new CborUInt(1n), v: new CborArray([]) },
        ]);
        const subBodyBytes = Cbor.encode(subBody);
        const nastyTx = new CborArray([Cbor.parse(subBodyBytes), Cbor.parse(wits), new CborSimple(null)]);
        const bodyBytes = Cbor.encode(new CborMap([
            { k: new CborUInt(0n), v: new CborArray([]) },
            { k: new CborUInt(1n), v: new CborArray([]) },
            { k: new CborUInt(2n), v: new CborUInt(0n) },
            { k: new CborUInt(23n), v: new CborArray([nastyTx]) },
        ]));
        const tx = new CborArray([Cbor.parse(bodyBytes), Cbor.parse(wits), new CborSimple(null), new CborSimple(true)]);
        const blockBody = new CborArray([new CborArray([tx]), new CborSimple(null), new CborSimple(null)]);
        const blockCbor = Cbor.encode(new CborArray([new CborUInt(8n), new CborArray([Cbor.parse(hex(headers.headers[0]!.headerHex)), blockBody])]));
        const view = decodePqBlockView(blockCbor, CFG);
        const body: any = view.block.transactionBodies[0];
        expect(toHex(body.hash.toBuffer())).toBe(toHex(blake2b_256(bodyBytes)));
        expect(body.subTransactions.length).toBe(1);
        const nasty = body.subTransactions[0];
        expect(toHex(nasty.body.hash.toBuffer())).toBe(toHex(blake2b_256(subBodyBytes)));
        expect(toHex(nasty.witnessSet.vkeyWitnesses[0].vkey)).toBe(toHex(vkeyObj));
    });
});
