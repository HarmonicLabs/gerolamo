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
import { blake2b_224, blake2b_256 } from "@harmoniclabs/crypto";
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
        if (opCert.signature === null) return false;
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

export interface PqOpcertAuthResult {
    /** Cold-key authorization checks out (reuse: structurally valid, the ancestor still has to prove it). */
    ok: boolean;
    /** true = the header carries the cold key + signature (introduction); false = reuse form, empty auth. */
    introduced: boolean;
}

/**
 * Operational-certificate authorization per gouroboros `VerifyOpCertAuth`: the header's
 * opcert form must equal the network's `opcertReuse` setting. Compact introduction:
 * `blake2b_224(coldVkeyObject) == issuer pool key hash` and the cold signature verifies.
 * Compact reuse (empty auth): `ok` with `introduced: false` — the caller must find the
 * ancestor that introduced this certificate.
 */
export function pqVerifyOpcertAuth(
    opcertReuse: boolean,
    issuer: Uint8Array,
    opCert: PqOpCert,
): PqOpcertAuthResult {
    if (!opCert.compact) {
        if (opcertReuse) return { ok: false, introduced: false }; // wire form vs network setting (ErrOpCertReuseForm)
        return { ok: pqVerifyOpcertSig(issuer, opCert), introduced: true };
    }
    if (!opcertReuse) return { ok: false, introduced: false };
    if (opCert.signature === null) return { ok: true, introduced: false };
    if (opCert.coldVkey === undefined || issuer.length !== 28) return { ok: false, introduced: false };
    try {
        const poolHash = new Uint8Array(blake2b_224(opCert.coldVkey));
        if (poolHash.length !== issuer.length || poolHash.some((b, i) => b !== issuer[i])) return { ok: false, introduced: false };
    } catch {
        return { ok: false, introduced: false };
    }
    return { ok: pqVerifyOpcertSig(opCert.coldVkey, opCert), introduced: true };
}

export interface PqOpcertReuseQuery {
    poolHash: string;
    hotVkey: string;
    counter: bigint;
    kesPeriod: bigint;
}

/** `true` when an ancestor header introduced exactly this certificate (same pool, hot key, counter, period). */
export type PqOpcertReuseKnown = (q: PqOpcertReuseQuery) => boolean;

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
    /** true when the opcert was accepted through its introducing ancestor (compact reuse header). */
    reused?: boolean;
}

/** The gate-on crypto checks of a PQ header, in the order the validator runs them. */
export function verifyPqHeaderCrypto(
    cfg: Pick<PQConfig, "vrfSeed" | "kesAlgId"> & { opcertReuse?: boolean },
    header: PqHeader,
    bodyBytes: Uint8Array,
    ctx: { vrfInput: Uint8Array; slot: bigint; slotsPerKesPeriod: bigint; maxKesEvolutions: bigint; opcertReuseKnown?: PqOpcertReuseKnown },
): PqHeaderCryptoResult {
    const vrf = pqVerifyVrf(cfg, header.body, ctx.vrfInput);
    const auth = pqVerifyOpcertAuth(cfg.opcertReuse ?? false, header.body.issuerPubKey, header.body.opCert);
    const reused = auth.ok && !auth.introduced;
    const opcert = auth.ok && (reused
        ? ctx.opcertReuseKnown?.({
            poolHash: Buffer.from(header.body.issuerPubKey).toString("hex"),
            hotVkey: Buffer.from(header.body.opCert.kesPubKey).toString("hex"),
            counter: header.body.opCert.sequenceNumber,
            kesPeriod: header.body.opCert.kesPeriod,
        }) === true
        : true);
    const kes = pqVerifyKes(cfg, bodyBytes, header, ctx.slot, ctx.slotsPerKesPeriod, ctx.maxKesEvolutions);
    return { vrf, opcert, kes, ok: vrf && opcert && kes, ...(reused ? { reused: true } : {}) };
}
