import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cbor } from "@harmoniclabs/cbor";
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
import { entries, intAt, items, mapGet, numAt, setItems, slice, bytesAt, hex } from "../db/minibf/cborWalk";
import { CIP_ALG_ID, OBJ_KIND } from "../pq/alg";
import { encodeObject } from "../pq/object";
import { mlDsa44 } from "../pq/schemes/ml_dsa";
import { pqCheckOpcert } from "../pq/opcert";
import { verifyPqWitnessObject } from "../pq/witnessVerify";
import { baseAddressBytes } from "./operator";
import { generatePqPoolKeys, loadPqColdSigningKey, loadPqKesSeed, loadPqVrfSigningKey, readPqOperationalCert, writePqPoolKeys } from "./keystorePq";
import { buildPqPoolRegistrationTx } from "./pqOnboard";
import { txFactsOfCbor } from "../db/minibf/blockFacts";

const fill = (n: number, b: number) => Uint8Array.from({ length: n }, () => b);

describe("PQ pool onboarding", () => {
    test("key generation, opcert, and registration tx witnesses/cert fields", () => {
        const vrfParamsSeed = fill(32, 0x42);
        const pool = generatePqPoolKeys(vrfParamsSeed, { coldSeed: fill(32, 0x22), vrfSeed: fill(32, 0x33), kesSeed: fill(32, 0x11) });
        expect(pool.cold.vkeyObj.length).toBe(901);
        expect(pool.vrfVkeyObj.length).toBe(6148);
        expect(pool.kesVkey.length).toBe(32);
        expect(pool.opcert.signatureObj.length).toBe(670);
        expect(pqCheckOpcert(pool.opcert, { currentKesPeriod: 0n, maxKesEvolutions: 62n, lastOnChainCounter: null, kesVkey: pool.kesVkey }))
            .toEqual({ ok: true, evolution: 0 });

        const paySeed = fill(32, 0x51), stakeSeed = fill(32, 0x52);
        const payObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, mlDsa44.publicKey(paySeed));
        const stakeObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, mlDsa44.publicKey(stakeSeed));
        const payHash = new Uint8Array(blake2b_224(payObj)), stakeHash = new Uint8Array(blake2b_224(stakeObj));
        const addressBytes = baseAddressBytes(0, payHash, stakeHash);
        const inputHash = fill(32, 0x77);
        const tx = buildPqPoolRegistrationTx({
            pool: { cold: pool.cold, vrfVkeyObj: pool.vrfVkeyObj },
            wallet: { payment: { seed: paySeed, vkeyObj: payObj }, stake: { seed: stakeSeed, vkeyObj: stakeObj }, addressBytes },
            input: { txHash: inputHash, index: 0, lovelace: 10_000_000_000n },
        });
        expect(tx.changeLovelace).toBe(9_497_000_000n);
        expect(hex(tx.txId)).toBe(hex(new Uint8Array(blake2b_256(tx.bodyBytes))));

        const b = tx.txBytes;
        const top = items(b, 0);
        expect(top.length).toBe(4);
        expect(b[top[2]!]).toBe(0xf6); // aux null
        expect(b[top[3]!]).toBe(0xf5); // is_valid true
        const body = top[0]!;
        expect(entries(b, body).map(([k]) => numAt(b, k))).toEqual([0, 1, 2, 4]);
        const out = items(b, mapGet(b, body, 1)!)[0]!;
        expect(entries(b, out).map(([k]) => numAt(b, k))).toEqual([0, 1]);
        expect(hex(bytesAt(b, mapGet(b, out, 0)!))).toBe(hex(addressBytes));
        expect(intAt(b, mapGet(b, out, 1)!)).toBe(9_497_000_000n);

        const certs = setItems(b, mapGet(b, body, 4)!);
        expect(certs.length).toBe(2);
        const cf0 = items(b, certs[0]!), cf1 = items(b, certs[1]!);
        expect(numAt(b, cf0[0]!)).toBe(7);
        expect(intAt(b, cf0[2]!)).toBe(2_000_000n);
        expect(numAt(b, cf1[0]!)).toBe(3);
        expect(cf1.length).toBe(10); // tag + 9 pool_params (metadata null)
        expect(hex(bytesAt(b, cf1[1]!))).toBe(hex(new Uint8Array(blake2b_224(pool.cold.vkeyObj))));
        expect(hex(bytesAt(b, cf1[2]!))).toBe(hex(new Uint8Array(blake2b_256(pool.vrfVkeyObj))));
        expect(intAt(b, cf1[4]!)).toBe(340_000_000n);
        expect(hex(bytesAt(b, cf1[6]!))).toBe("e0" + hex(stakeHash));

        const wits = setItems(b, mapGet(b, top[1]!, 0)!);
        expect(wits.length).toBe(3);
        for (const wq of wits) {
            const pair = items(b, wq);
            const vk = bytesAt(b, pair[0]!), sg = bytesAt(b, pair[1]!);
            expect(verifyPqWitnessObject(vk, sg, tx.bodyHash)).toBe(true);
        }
        expect(hex(tx.txBytes.slice(0, 1))).toBe("84"); // 4-element tx array
        Cbor.parse(tx.txBytes); // well-formed CBOR
    });

    test("pool update re-registration carries pledge and no stake cert or deposits", () => {
        const vrfParamsSeed = fill(32, 0x42);
        const pool = generatePqPoolKeys(vrfParamsSeed, { coldSeed: fill(32, 0x22), vrfSeed: fill(32, 0x33), kesSeed: fill(32, 0x11) });
        const paySeed = fill(32, 0x51), stakeSeed = fill(32, 0x52);
        const payObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, mlDsa44.publicKey(paySeed));
        const stakeObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, mlDsa44.publicKey(stakeSeed));
        const payHash = new Uint8Array(blake2b_224(payObj)), stakeHash = new Uint8Array(blake2b_224(stakeObj));
        const addressBytes = baseAddressBytes(0, payHash, stakeHash);
        const tx = buildPqPoolRegistrationTx({
            pool: { cold: pool.cold, vrfVkeyObj: pool.vrfVkeyObj },
            wallet: { payment: { seed: paySeed, vkeyObj: payObj }, stake: { seed: stakeSeed, vkeyObj: stakeObj }, addressBytes },
            input: { txHash: fill(32, 0x77), index: 1, lovelace: 8_491_012_853n },
            fee: 1_000_000n,
            pledge: 1_000_000_000n,
            poolUpdate: true,
        });
        expect(tx.changeLovelace).toBe(8_490_012_853n);
        const b = tx.txBytes, top = items(b, 0), body = top[0]!;
        const certs = setItems(b, mapGet(b, body, 4)!);
        expect(certs.length).toBe(1);
        const cf = items(b, certs[0]!);
        expect(numAt(b, cf[0]!)).toBe(3);
        expect(cf.length).toBe(10);
        expect(intAt(b, cf[3]!)).toBe(1_000_000_000n);
        expect(intAt(b, cf[4]!)).toBe(340_000_000n);
        const txFacts = txFactsOfCbor(b, 8);
        expect(txFacts.certs.filter((c) => c.tag === 3).length).toBe(1);
        expect(txFacts.certs.filter((c) => c.tag === 7).length).toBe(0);
    });

    test("writePqPoolKeys round-trips through the Bursa PQ envelope loaders", () => {
        const dir = mkdtempSync(join(tmpdir(), "pqkeys-"));
        try {
            const vrfParamsSeed = fill(32, 0x42);
            const pool = generatePqPoolKeys(vrfParamsSeed, { coldSeed: fill(32, 0x22), vrfSeed: fill(32, 0x33), kesSeed: fill(32, 0x11) });
            writePqPoolKeys(dir, pool);
            expect(hex(loadPqColdSigningKey(join(dir, "cold.skey")).vkeyObj)).toBe(hex(pool.cold.vkeyObj));
            const vrf = loadPqVrfSigningKey(join(dir, "vrf.skey"), join(dir, "vrf.vkey"), vrfParamsSeed);
            expect(hex(vrf.vkeyObj)).toBe(hex(pool.vrfVkeyObj));
            expect(hex(loadPqKesSeed(join(dir, "kes.seed")))).toBe(hex(pool.kesSeed));
            expect(hex(readPqOperationalCert(join(dir, "node.cert")).cert.signatureObj)).toBe(hex(pool.opcert.signatureObj));
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});
