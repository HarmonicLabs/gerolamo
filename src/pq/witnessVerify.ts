/**
 * CIP-0206 transaction witness verification (pure TS, no wasm): the gate-on counterpart
 * of the ed25519 witness pool. gouroboros `ValidatePQWitnesses`: every vkey witness key
 * and signature must be CIP-0206 objects, the signature over the tx body hash, any
 * signature scheme accepted (ML-DSA-44 wallets on the Quantum Dingo devnet).
 */
import { CIP_ALG_ID } from "./alg";
import { decodeObject, isSignatureObject, isSignaturePublicKeyObject } from "./object";
import { mlDsa44, mlDsa65, mlDsa87 } from "./schemes/ml_dsa";
import { slhDsaSha2128s } from "./schemes/slh_dsa";
import type { SignatureScheme } from "./schemes/types";

// shortcut: FN-DSA-512 (0xF001) witnesses are refused until the pure-TS port (Phase P); it is still Go wasm here.
const WITNESS_SCHEMES = new Map<number, SignatureScheme>([
    [CIP_ALG_ID.ML_DSA_44, mlDsa44],
    [CIP_ALG_ID.ML_DSA_65, mlDsa65],
    [CIP_ALG_ID.ML_DSA_87, mlDsa87],
    [CIP_ALG_ID.SLH_DSA_SHA2_128S, slhDsaSha2128s],
]);

/** Verify a CIP-0206 vkey witness: public-key + signature objects of the same alg over `message`. */
export function verifyPqWitnessObject(vkeyObj: Uint8Array, signatureObj: Uint8Array, message: Uint8Array): boolean {
    try {
        if (!isSignaturePublicKeyObject(vkeyObj) || !isSignatureObject(signatureObj)) return false;
        const pk = decodeObject(vkeyObj);
        const sig = decodeObject(signatureObj);
        if (pk.algId !== sig.algId) return false;
        const scheme = WITNESS_SCHEMES.get(pk.algId);
        if (!scheme) return false;
        return scheme.verify(pk.body, message, sig.body);
    } catch {
        return false;
    }
}
