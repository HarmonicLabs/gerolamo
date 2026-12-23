import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { envelopeOfBytes, writeTextEnvelope } from "./keystore";
import {
    PQEnvelopeType,
    encodePqOperationalCert,
    loadPqColdSigningKey,
    loadPqColdVerificationKey,
    loadPqKesVerificationKey,
    loadPqVrfSigningKey,
    readPqOperationalCert,
} from "./keystorePq";
import { pqCheckOpcert, pqGenerateColdKey, pqSignOpcert } from "../pq/opcert";
import { sum6KesFndsa512 } from "../pq/schemes/sum6kes";
import { lav128fs } from "../pq/schemes/lav";
import { LOCAL_ALG_ID, OBJ_KIND } from "../pq/alg";
import { encodeObject } from "../pq/object";

const fill = (b: number) => new Uint8Array(32).fill(b);
const dir = mkdtempSync(join(tmpdir(), "pq-keys-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const write = (name: string, type: string, bytes: Uint8Array) => {
    const p = join(dir, name);
    writeTextEnvelope(p, envelopeOfBytes(type, "", bytes));
    return p;
};

describe("PQ keystore: Bursa TextEnvelope key files", () => {
    test("cold signing key (seed) and verification key (FN-DSA object) load and validate", () => {
        const cold = pqGenerateColdKey(fill(0x22));
        const skey = write("cold.skey", PQEnvelopeType.coldSigningKey, cold.seed);
        const vkey = write("cold.vkey", PQEnvelopeType.coldVerificationKey, cold.vkeyObj);
        expect(Buffer.from(loadPqColdSigningKey(skey).vkeyObj).toString("hex")).toBe(Buffer.from(cold.vkeyObj).toString("hex"));
        expect(Buffer.from(loadPqColdVerificationKey(vkey)).toString("hex")).toBe(Buffer.from(cold.vkeyObj).toString("hex"));
        const bad = write("bad.vkey", PQEnvelopeType.coldVerificationKey, fill(0x01));
        expect(() => loadPqColdVerificationKey(bad)).toThrow();
        const classical = write("classic.skey", "StakePoolSigningKey_ed25519", cold.seed);
        expect(() => loadPqColdSigningKey(classical)).toThrow(/TextEnvelope type/);
    });

    test("VRF seed derives the LaV public key object under the genesis seed and checks vrf.vkey", () => {
        const vrfSeed = fill(0x33);
        const vkeyObj = encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, lav128fs.publicKey(fill(0x42), vrfSeed));
        const skey = write("vrf.skey", PQEnvelopeType.vrfSigningKey, vrfSeed);
        const vkey = write("vrf.vkey", PQEnvelopeType.vrfVerificationKey, vkeyObj);
        const loaded = loadPqVrfSigningKey(skey, vkey, fill(0x42));
        expect(Buffer.from(loaded.seed).toString("hex")).toBe(Buffer.from(vrfSeed).toString("hex"));
        expect(Buffer.from(loaded.vkeyObj).toString("hex")).toBe(Buffer.from(vkeyObj).toString("hex"));
        // a vkey file for another key seed is refused
        const other = encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, lav128fs.publicKey(fill(0x42), fill(0x44)));
        const otherPath = write("other.vkey", PQEnvelopeType.vrfVerificationKey, other);
        expect(() => loadPqVrfSigningKey(skey, otherPath, fill(0x42))).toThrow(/vrf\.vkey does not match/);
    });

    test("KES root verification key: 32 bytes", () => {
        const root = sum6KesFndsa512.publicKey(fill(0x11));
        const p = write("kes.vkey", PQEnvelopeType.kesVerificationKey, root);
        expect(Buffer.from(loadPqKesVerificationKey(p)).toString("hex")).toBe(Buffer.from(root).toString("hex"));
    });

    test("opcert envelope [[kes, counter, period, coldSigObject], coldVkeyObject] round-trips", () => {
        const cold = pqGenerateColdKey(fill(0x22));
        const cert = pqSignOpcert(sum6KesFndsa512.publicKey(fill(0x11)), 5n, 7n, cold);
        const env = encodePqOperationalCert({ cert, coldVkey: cold.vkeyObj });
        expect(env.type).toBe(PQEnvelopeType.operationalCert);
        const p = join(dir, "node.cert");
        writeTextEnvelope(p, env);
        const loaded = readPqOperationalCert(p);
        expect(loaded.cert.counter).toBe(5n);
        expect(loaded.cert.kesPeriod).toBe(7n);
        expect(Buffer.from(loaded.cert.kesVkey).toString("hex")).toBe(Buffer.from(cert.kesVkey).toString("hex"));
        expect(Buffer.from(loaded.cert.signatureObj).toString("hex")).toBe(Buffer.from(cert.signatureObj).toString("hex"));
        expect(Buffer.from(loaded.coldVkey).toString("hex")).toBe(Buffer.from(cold.vkeyObj).toString("hex"));
        // the loaded certificate passes the PQ opcert check (cold signature + KES root + window)
        const check = pqCheckOpcert(loaded.cert, {
            currentKesPeriod: 7n,
            maxKesEvolutions: 62n,
            lastOnChainCounter: null,
            kesVkey: sum6KesFndsa512.publicKey(fill(0x11)),
        });
        expect(check.ok).toBe(true);
    });
});
