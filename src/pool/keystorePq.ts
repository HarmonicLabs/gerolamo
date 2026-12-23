/**
 * Post-quantum pool key files: the TextEnvelope formats Bursa writes on its
 * `pq-prototype` branch (`pq.go` + `internal/cli/pq_pool.go`), so an operator's
 * PQ cold / VRF / KES keys and opcert are readable as-is.
 *
 * Unlike the classical keystore this loads the Go PQ wasm (via `schemes/`), so
 * keep it out of the validation-worker import graph.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Cbor, CborArray, CborBytes, CborUInt } from "@harmoniclabs/cbor";
import { envelopeBytes, envelopeOfBytes, readTextEnvelope, writeTextEnvelope, type TextEnvelope } from "./keystore";
import { LOCAL_ALG_ID, OBJ_KIND } from "../pq/alg";
import { decodeAs } from "../pq/object";
import { encodeObject } from "../pq/object";
import { pqGenerateColdKey, pqSignOpcert, type PqColdKey, type PqOpcertFields } from "../pq/opcert";
import { lav128fs } from "../pq/schemes/lav";
import { hashedCompactSum6KesFndsa512 } from "../pq/schemes/sum6kes";

/** Envelope `type` strings of the Bursa PQ key files (`*_EXPERIMENTAL` suffix as written there). */
export const PQEnvelopeType = {
    coldSigningKey: "StakePoolSigningKeyPQ_fndsa512_EXPERIMENTAL",
    coldVerificationKey: "StakePoolVerificationKeyPQ_fndsa512_EXPERIMENTAL",
    vrfSigningKey: "VrfSigningKeyPQ_lav128_EXPERIMENTAL",
    vrfVerificationKey: "VrfVerificationKeyPQ_lav128_EXPERIMENTAL",
    kesVerificationKey: "KesVerificationKeyPQ_sum6kes_fndsa512_EXPERIMENTAL",
    operationalCert: "NodeOperationalCertificatePQ_EXPERIMENTAL",
} as const;

const bytesEqual = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** Pool cold signing key: CBOR bytestring holding the 32-byte FN-DSA-512 seed. */
export function loadPqColdSigningKey(path: string): PqColdKey {
    return pqGenerateColdKey(envelopeBytes(readTextEnvelope(path, PQEnvelopeType.coldSigningKey), 32));
}

/** Pool cold verification key: the 901-byte FN-DSA-512 public key object. */
export function loadPqColdVerificationKey(path: string): Uint8Array {
    const obj = envelopeBytes(readTextEnvelope(path, PQEnvelopeType.coldVerificationKey));
    decodeAs(obj, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY);
    return obj;
}

/** VRF signing key: 32-byte LaV key seed; the public key object derives from it and the genesis `vrfParamsSeed`. */
export function loadPqVrfSigningKey(
    skeyPath: string,
    vkeyPath: string | undefined,
    vrfParamsSeed: Uint8Array,
): { seed: Uint8Array; vkeyObj: Uint8Array } {
    const seed = envelopeBytes(readTextEnvelope(skeyPath, PQEnvelopeType.vrfSigningKey), 32);
    const vkeyObj = encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, lav128fs.publicKey(vrfParamsSeed, seed));
    if (vkeyPath) {
        const declared = envelopeBytes(readTextEnvelope(vkeyPath, PQEnvelopeType.vrfVerificationKey));
        if (!bytesEqual(declared, vkeyObj)) throw new Error("vrf.vkey does not match vrf.skey");
    }
    return { seed, vkeyObj };
}

/** KES verification key: the 32-byte Sum6 root. */
export function loadPqKesVerificationKey(path: string): Uint8Array {
    return envelopeBytes(readTextEnvelope(path, PQEnvelopeType.kesVerificationKey), 32);
}

export interface PqOperationalCert {
    cert: PqOpcertFields;
    coldVkey: Uint8Array;
}

/** `node.cert`: `[[kes_vkey, counter, kes_period, cold_signature_object], cold_vkey_object]`. */
export function decodePqOperationalCert(env: TextEnvelope): PqOperationalCert {
    const c = Cbor.parse(Uint8Array.from(Buffer.from(env.cborHex, "hex")));
    if (!(c instanceof CborArray) || c.array.length !== 2 || !(c.array[1] instanceof CborBytes)) {
        throw new Error("PQ opcert envelope is not [[kes_vkey, counter, kes_period, cold_sig], cold_vkey]");
    }
    const cert = c.array[0];
    if (!(cert instanceof CborArray) || cert.array.length !== 4) throw new Error("PQ opcert is not a 4-element array");
    const [k, n, p, s] = cert.array;
    if (!(k instanceof CborBytes) || !(n instanceof CborUInt) || !(p instanceof CborUInt) || !(s instanceof CborBytes)) {
        throw new Error("PQ opcert element types");
    }
    if (k.bytes.length !== 32) throw new Error("PQ opcert KES vkey must be 32 bytes");
    const coldVkeyObj = c.array[1].bytes;
    decodeAs(coldVkeyObj, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY);
    decodeAs(s.bytes, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.SIGNATURE);
    return {
        cert: { kesVkey: k.bytes, counter: n.num, kesPeriod: p.num, signatureObj: s.bytes, coldVkeyObj },
        coldVkey: coldVkeyObj,
    };
}

export function encodePqOperationalCert(oc: PqOperationalCert): TextEnvelope {
    const c = oc.cert;
    const cbor = Cbor.encode(new CborArray([
        new CborArray([new CborBytes(c.kesVkey), new CborUInt(c.counter), new CborUInt(c.kesPeriod), new CborBytes(c.signatureObj)]),
        new CborBytes(c.coldVkeyObj),
    ]));
    return { type: PQEnvelopeType.operationalCert, description: "", cborHex: hex(cbor) };
}

export function readPqOperationalCert(path: string): PqOperationalCert {
    return decodePqOperationalCert(readTextEnvelope(path, PQEnvelopeType.operationalCert));
}

/** Pool keys generated offline: cold FN-DSA-512, LaV-128-FS VRF, hashed-compact Sum6 KES + opcert. */
export interface PqPoolKeys {
    cold: PqColdKey;
    vrfSeed: Uint8Array;
    vrfVkeyObj: Uint8Array;
    kesSeed: Uint8Array;
    kesVkey: Uint8Array;
    opcert: PqOpcertFields;
}

const bytes32 = (s: Uint8Array | undefined): Uint8Array =>
    s === undefined ? new Uint8Array(randomBytes(32)) : Uint8Array.from(s);

export function generatePqPoolKeys(
    vrfParamsSeed: Uint8Array,
    seeds: { coldSeed?: Uint8Array; vrfSeed?: Uint8Array; kesSeed?: Uint8Array } = {},
): PqPoolKeys {
    const cold = pqGenerateColdKey(seeds.coldSeed);
    const vrfSeed = bytes32(seeds.vrfSeed);
    const vrfVkeyObj = encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, lav128fs.publicKey(vrfParamsSeed, vrfSeed));
    const kesSeed = bytes32(seeds.kesSeed);
    const kesVkey = hashedCompactSum6KesFndsa512.publicKey(kesSeed);
    if (kesVkey.length !== 32) throw new Error("KES root must be 32 bytes");
    const opcert = pqSignOpcert(kesVkey, 0n, 0n, cold);
    return { cold, vrfSeed, vrfVkeyObj, kesSeed, kesVkey, opcert };
}

/** Write Bursa-compatible PQ key envelopes; `kes.seed` (hex) keeps the 32-byte seed for the TS KES scheme. */
export function writePqPoolKeys(dir: string, keys: PqPoolKeys): void {
    mkdirSync(dir, { recursive: true });
    writeTextEnvelope(join(dir, "cold.skey"), envelopeOfBytes(PQEnvelopeType.coldSigningKey, "Cold Signing Key (post-quantum, experimental)", keys.cold.seed));
    writeTextEnvelope(join(dir, "cold.vkey"), envelopeOfBytes(PQEnvelopeType.coldVerificationKey, "Cold Verification Key (post-quantum, experimental)", keys.cold.vkeyObj));
    writeTextEnvelope(join(dir, "vrf.skey"), envelopeOfBytes(PQEnvelopeType.vrfSigningKey, "VRF Signing Key (post-quantum, experimental)", keys.vrfSeed));
    writeTextEnvelope(join(dir, "vrf.vkey"), envelopeOfBytes(PQEnvelopeType.vrfVerificationKey, "VRF Verification Key (post-quantum, experimental)", keys.vrfVkeyObj));
    writeTextEnvelope(join(dir, "kes.vkey"), envelopeOfBytes(PQEnvelopeType.kesVerificationKey, "KES Verification Key (post-quantum, experimental)", keys.kesVkey));
    writeTextEnvelope(join(dir, "node.cert"), encodePqOperationalCert({ cert: keys.opcert, coldVkey: keys.cold.vkeyObj }));
    writeFileSync(join(dir, "kes.seed"), hex(keys.kesSeed) + "\n", { mode: 0o600 });
}

/** TS KES seed saved by `writePqPoolKeys` (Bursa's kes.skey holds the expanded key instead). */
export function loadPqKesSeed(path: string): Uint8Array {
    const t = readFileSync(path, "utf8").trim();
    if (!/^[0-9a-fA-F]{64}$/.test(t)) throw new Error("kes.seed: expected 64 hex chars");
    return Uint8Array.from(Buffer.from(t, "hex"));
}
