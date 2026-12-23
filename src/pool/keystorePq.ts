/**
 * Post-quantum pool key files: the TextEnvelope formats Bursa writes on its
 * `pq-prototype` branch (`pq.go` + `internal/cli/pq_pool.go`), so an operator's
 * PQ cold / VRF / KES keys and opcert are readable as-is.
 *
 * Unlike the classical keystore this loads the Go PQ wasm (via `schemes/`), so
 * keep it out of the validation-worker import graph.
 */
import { Cbor, CborArray, CborBytes, CborUInt } from "@harmoniclabs/cbor";
import { envelopeBytes, readTextEnvelope, type TextEnvelope } from "./keystore";
import { LOCAL_ALG_ID, OBJ_KIND } from "../pq/alg";
import { decodeAs } from "../pq/object";
import { encodeObject } from "../pq/object";
import { pqGenerateColdKey, type PqColdKey, type PqOpcertFields } from "../pq/opcert";
import { lav128fs } from "../pq/schemes/lav";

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
