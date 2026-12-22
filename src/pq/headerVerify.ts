/**
 * Post-quantum header verification (Phase 5): the gate-on counterparts of the
 * classical VRF / opcert / KES checks. Conformance: gouroboros `pq-prototype`
 * `ledger/verify_block.go` (verifyPQVrf), `ledger/verify_opcert.go`
 * (verifyOpCertSignaturePQ), `ledger/verify_kes.go` (verifyKesComponentsPQ).
 *
 * Gate on: the issuer and the opcert signature are CIP-0206 signature objects
 * (FN-DSA-512 here), the VRF is a LaV-128-FS certificate under the genesis seed
 * with a 128-byte output, the KES signature is the gate's 0xF101/0xF102 object
 * and the hot KES root stays raw 32 bytes. Anything malformed fails closed.
 */
import { blake2b_256 } from "@harmoniclabs/crypto";
import { LOCAL_ALG_ID, OBJ_KIND } from "./alg";
import type { PQConfig } from "./config";
import { decodeAs } from "./object";
import { pqKesVerifyObject } from "./opcert";
import { fnDsa512 } from "./schemes/fn_dsa";
import { lav128fs } from "./schemes/lav";
import { opcertSigningBytes } from "../pool/keystore";
import type { PqHeader, PqHeaderBody, PqOpCert } from "./header";

/** CPraos leader value: BLAKE2b-256("L" || LaV output) — same rule as the 64-byte classical output. */
export function pqLeaderValue(vrfOutput: Uint8Array): Uint8Array {
    const tagged = new Uint8Array(1 + vrfOutput.length);
    tagged[0] = 0x4c; // "L"
    tagged.set(vrfOutput, 1);
    return new Uint8Array(blake2b_256(tagged));
}

/** LaV certificate verification against `vrfInput` (praosVrfInput(slot, nonce)); gate off -> false. */
export function pqVerifyVrf(
    cfg: Pick<PQConfig, "vrfSeed">,
    body: Pick<PqHeaderBody, "vrfPubKey" | "vrfResult">,
    vrfInput: Uint8Array,
): boolean {
    if (!cfg.vrfSeed) return false;
    try {
        const pkBody = decodeAs(body.vrfPubKey, LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY).body;
        const proofBody = decodeAs(body.vrfResult.proof, LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF).body;
        return lav128fs.verify(cfg.vrfSeed, pkBody, vrfInput, body.vrfResult.proofHash, proofBody);
    } catch {
        return false;
    }
}

/** Cold-key signature over the operational certificate (`OpCertSignableBytes`), FN-DSA-512 objects. */
export function pqVerifyOpcertSig(issuerPubKey: Uint8Array, opCert: PqOpCert): boolean {
    try {
        const pk = decodeAs(issuerPubKey, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY).body;
        const sig = decodeAs(opCert.signature, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.SIGNATURE).body;
        return fnDsa512.verify(
            pk,
            opcertSigningBytes(opCert.kesPubKey, opCert.sequenceNumber, opCert.kesPeriod),
            sig,
        );
    } catch {
        return false;
    }
}

/**
 * KES object verification at the slot's evolution, with the opcert period window
 * (`opcert.kesPeriod <= slotPeriod < opcert.kesPeriod + maxKesEvolutions`, matching
 * the classical `verifyKESSignature`). `bodyBytes` must be the KES-signed header
 * body bytes, not a re-encoding.
 */
export function pqVerifyKes(
    cfg: Pick<PQConfig, "kesAlgId">,
    bodyBytes: Uint8Array,
    header: PqHeader,
    slot: bigint,
    slotsPerKesPeriod: bigint,
    maxKesEvolutions: bigint,
): boolean {
    if (slotsPerKesPeriod <= 0n) return false;
    const slotPeriod = slot / slotsPerKesPeriod;
    const start = header.body.opCert.kesPeriod;
    if (slotPeriod < start) return false;
    if (slotPeriod >= start + maxKesEvolutions) return false;
    return pqKesVerifyObject(
        cfg,
        header.body.opCert.kesPubKey,
        Number(slotPeriod - start),
        bodyBytes,
        header.kesSignature,
    );
}

export interface PqHeaderCryptoResult {
    vrf: boolean;
    opcert: boolean;
    kes: boolean;
    ok: boolean;
}

/** The three gate-on crypto checks of a PQ header, in the order the validator runs them. */
export function verifyPqHeaderCrypto(
    cfg: Pick<PQConfig, "vrfSeed" | "kesAlgId">,
    header: PqHeader,
    bodyBytes: Uint8Array,
    ctx: { vrfInput: Uint8Array; slot: bigint; slotsPerKesPeriod: bigint; maxKesEvolutions: bigint },
): PqHeaderCryptoResult {
    const vrf = pqVerifyVrf(cfg, header.body, ctx.vrfInput);
    const opcert = pqVerifyOpcertSig(header.body.issuerPubKey, header.body.opCert);
    const kes = pqVerifyKes(cfg, bodyBytes, header, ctx.slot, ctx.slotsPerKesPeriod, ctx.maxKesEvolutions);
    return { vrf, opcert, kes, ok: vrf && opcert && kes };
}
