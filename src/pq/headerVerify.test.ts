import { describe, expect, test } from "bun:test";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { Cbor } from "@harmoniclabs/cbor";
import { LOCAL_ALG_ID, CIP_ALG_ID, OBJ_KIND } from "./alg";
import { encodeObject } from "./object";
import { pqGenerateColdKey, pqKesSignObject, pqSignOpcert } from "./opcert";
import { lav128fs } from "./schemes/lav";
import { mlDsa44 } from "./schemes/ml_dsa";
import { sum6KesFndsa512 } from "./schemes/sum6kes";
import { opcertSigningBytes } from "../pool/keystore";
import { decodePqHeaderBody, encodePqHeaderBody, type PqHeader } from "./header";
import {
    pqLeaderValue,
    pqVerifyKes,
    pqVerifyOpcertSig,
    pqVerifyVrf,
    verifyPqHeaderCrypto,
} from "./headerVerify";

const fill = (b: number) => new Uint8Array(32).fill(b);

const VRF_SEED = fill(0x42); // genesis pqCrypto.vrfParamsSeed
const VRF_KEY_SEED = fill(0x33);
const KES_SEED = fill(0x11);
const COLD_SEED = fill(0x22);
const KES_CFG = { kesAlgId: LOCAL_ALG_ID.SUM6KES_FN_DSA_512 };
const VRF_CFG = { vrfSeed: VRF_SEED };

const SLOT = 30n;
const SLOTS_PER_KES_PERIOD = 10n; // slot period 3
const OP_CERT_PERIOD = 3n;
const MAX_KES_EVOLUTIONS = 62n;

const VRF_INPUT = fill(0x07);

function build(): { header: PqHeader; bodyBytes: Uint8Array } {
    const cold = pqGenerateColdKey(COLD_SEED);
    const kesRoot = sum6KesFndsa512.publicKey(KES_SEED);
    const opcert = pqSignOpcert(kesRoot, 0n, OP_CERT_PERIOD, cold);
    const vrfPk = lav128fs.publicKey(VRF_SEED, VRF_KEY_SEED);
    const vrfProof = lav128fs.prove(VRF_SEED, VRF_KEY_SEED, VRF_INPUT);
    const bodyBytes = encodePqHeaderBody({
        blockNumber: 10n,
        slot: SLOT,
        prevHash: fill(0xaa),
        issuerPubKey: cold.vkeyObj,
        vrfPubKey: encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, vrfPk),
        vrfResult: {
            proofHash: vrfProof.output,
            proof: encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, vrfProof.proof),
        },
        blockBodySize: 0,
        blockBodyHash: fill(0xbb),
        opCert: {
            kesPubKey: opcert.kesVkey,
            sequenceNumber: opcert.counter,
            kesPeriod: opcert.kesPeriod,
            signature: opcert.signatureObj,
        },
        protocolVersion: { major: 12, minor: 0 },
        leiosCertified: false,
        ebAnnouncement: null,
    });
    return {
        header: { body: decodeBody(bodyBytes), kesSignature: pqKesSignObject(KES_CFG, KES_SEED, 0, bodyBytes) },
        bodyBytes,
    };
}

function decodeBody(bytes: Uint8Array) {
    return decodePqHeaderBody(Cbor.parse(bytes));
}

describe("PQ header crypto verification", () => {
    const { header, bodyBytes } = build();
    const ctx = {
        vrfInput: VRF_INPUT,
        slot: SLOT,
        slotsPerKesPeriod: SLOTS_PER_KES_PERIOD,
        maxKesEvolutions: MAX_KES_EVOLUTIONS,
    };

    test("a generated PQ header passes all three gate-on checks", () => {
        const r = verifyPqHeaderCrypto({ ...VRF_CFG, ...KES_CFG }, header, bodyBytes, ctx);
        expect(r).toEqual({ vrf: true, opcert: true, kes: true, ok: true });
    });

    test("LaV VRF fails on a wrong input or output", () => {
        expect(pqVerifyVrf(VRF_CFG, header.body, VRF_INPUT)).toBe(true);
        expect(pqVerifyVrf(VRF_CFG, header.body, fill(0x08))).toBe(false);
        expect(pqVerifyVrf({ vrfSeed: null }, header.body, VRF_INPUT)).toBe(false);
        const bad = {
            ...header.body,
            vrfResult: { ...header.body.vrfResult, proofHash: fill(0) },
        };
        expect(pqVerifyVrf(VRF_CFG, bad, VRF_INPUT)).toBe(false);
    });

    test("opcert signature fails for another cold key or a tampered signature", () => {
        expect(pqVerifyOpcertSig(header.body.issuerPubKey, header.body.opCert)).toBe(true);
        const otherCold = pqGenerateColdKey(fill(0x44));
        expect(pqVerifyOpcertSig(otherCold.vkeyObj, header.body.opCert)).toBe(false);
        const sig = Uint8Array.from(header.body.opCert.signature!);
        sig[sig.length - 1] ^= 0xff;
        const tampered = { ...header.body.opCert, signature: sig };
        expect(pqVerifyOpcertSig(header.body.issuerPubKey, tampered)).toBe(false);
    });

    test("KES object verifies at the slot's evolution and obeys the opcert window", () => {
        expect(pqVerifyKes(KES_CFG, bodyBytes, header, SLOT, SLOTS_PER_KES_PERIOD, MAX_KES_EVOLUTIONS)).toBe(true);
        // slot before the opcert's KES period
        expect(pqVerifyKes(KES_CFG, bodyBytes, header, 20n, SLOTS_PER_KES_PERIOD, MAX_KES_EVOLUTIONS)).toBe(false);
        // expired: slot period == opcert period + max evolutions
        expect(pqVerifyKes(KES_CFG, bodyBytes, header, (OP_CERT_PERIOD + MAX_KES_EVOLUTIONS) * SLOTS_PER_KES_PERIOD, SLOTS_PER_KES_PERIOD, MAX_KES_EVOLUTIONS)).toBe(false);
        // body not the signed bytes
        const other = new Uint8Array(bodyBytes);
        other[other.length - 1] ^= 0xff;
        expect(pqVerifyKes(KES_CFG, other, header, SLOT, SLOTS_PER_KES_PERIOD, MAX_KES_EVOLUTIONS)).toBe(false);

        // evolution 1: signed at period 1, validated one KES period later
        const evolved: PqHeader = { ...header, kesSignature: pqKesSignObject(KES_CFG, KES_SEED, 1, bodyBytes) };
        expect(pqVerifyKes(KES_CFG, bodyBytes, evolved, 40n, SLOTS_PER_KES_PERIOD, MAX_KES_EVOLUTIONS)).toBe(true);
        expect(pqVerifyKes(KES_CFG, bodyBytes, evolved, SLOT, SLOTS_PER_KES_PERIOD, MAX_KES_EVOLUTIONS)).toBe(false);
    });

    test("an ML-DSA-44 cold key opcert verifies (Quantum Dingo block 37,321 case)", () => {
        const coldSeed = fill(0x55);
        const vkeyObj = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, mlDsa44.publicKey(coldSeed));
        const kesVkey = sum6KesFndsa512.publicKey(KES_SEED);
        const opcert = {
            kesPubKey: kesVkey,
            sequenceNumber: 0n,
            kesPeriod: OP_CERT_PERIOD,
            signature: encodeObject(
                CIP_ALG_ID.ML_DSA_44,
                OBJ_KIND.SIGNATURE,
                mlDsa44.sign(coldSeed, opcertSigningBytes(kesVkey, 0n, OP_CERT_PERIOD)),
            ),
        };
        expect(pqVerifyOpcertSig(vkeyObj, opcert)).toBe(true);
        const otherVkey = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, mlDsa44.publicKey(fill(0x66)));
        expect(pqVerifyOpcertSig(otherVkey, opcert)).toBe(false);
    });

    test("leader value is BLAKE2b-256('L' || 128-byte output)", () => {
        const out = new Uint8Array(128).fill(0x5a);
        const expected = new Uint8Array(blake2b_256(new Uint8Array([0x4c, ...out])));
        expect(pqLeaderValue(out)).toEqual(expected);
        expect(pqLeaderValue(out).length).toBe(32);
    });
});
