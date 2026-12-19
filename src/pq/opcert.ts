import { LOCAL_ALG_ID, OBJ_KIND } from "./alg";
import { decodeAs, encodeObject } from "./object";
import type { PQConfig } from "./config";
import type { KESPrimitive } from "./schemes/types";
import { fnDsa512 } from "./schemes/fn_dsa";
import { sum6KesFndsa512, hashedCompactSum6KesFndsa512 } from "./schemes/sum6kes";
import { opcertSigningBytes } from "../pool/keystore";

/**
 * Post-quantum pool credentials for PQ networks (docs/pq/PLAN.md Phase 4):
 * cold key is an FN-DSA-512 CIP-0206 object (0xF001 pk, 897 B body), the opcert
 * signature is an object (0xF001 sig, 666 B body); the KES root stays raw 32 B.
 */
export interface PqColdKey {
    readonly seed: Uint8Array;
    readonly pkBody: Uint8Array;
    readonly vkeyObj: Uint8Array;
}

export function pqGenerateColdKey(seed?: Uint8Array): PqColdKey {
    const s = seed === undefined ? crypto.getRandomValues(new Uint8Array(32)) : Uint8Array.from(seed);
    if (s.length !== fnDsa512.seedSize) throw new Error(`FN-DSA-512 seed must be ${fnDsa512.seedSize} bytes`);
    const pkBody = fnDsa512.publicKey(s);
    return {
        seed: s,
        pkBody,
        vkeyObj: encodeObject(LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY, pkBody),
    };
}

export function pqColdVkeyBody(vkeyObj: Uint8Array): Uint8Array {
    return decodeAs(vkeyObj, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY).body;
}

export interface PqOpcertFields {
    readonly coldVkeyObj: Uint8Array;
    readonly kesVkey: Uint8Array;
    readonly counter: bigint;
    readonly kesPeriod: bigint;
    readonly signatureObj: Uint8Array;
}

/** Issue an operational certificate with the PQ cold key (offline, like `issue-op-cert`). */
export function pqSignOpcert(
    kesVkey: Uint8Array,
    counter: bigint,
    kesPeriod: bigint,
    cold: PqColdKey,
): PqOpcertFields {
    if (kesVkey.length !== 32) throw new Error("KES vkey must be 32 bytes");
    const sigBody = fnDsa512.sign(cold.seed, opcertSigningBytes(kesVkey, counter, kesPeriod));
    return {
        coldVkeyObj: cold.vkeyObj,
        kesVkey: Uint8Array.from(kesVkey),
        counter,
        kesPeriod,
        signatureObj: encodeObject(LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.SIGNATURE, sigBody),
    };
}

export interface PqOpcertCheckInput {
    currentKesPeriod: bigint;
    maxKesEvolutions: bigint;
    lastOnChainCounter: bigint | null;
    kesVkey: Uint8Array;
}

export type PqOpcertCheck = { ok: true; evolution: number } | { ok: false; reason: string };

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Verify a PQ opcert exactly like `checkOperationalCert`: cold signature, KES
 * key match, period window, counter progression. Malformed objects fail closed.
 */
export function pqCheckOpcert(oc: PqOpcertFields, input: PqOpcertCheckInput): PqOpcertCheck {
    if (oc.coldVkeyObj.length === 0 || oc.signatureObj.length === 0) {
        return { ok: false, reason: "cold signature invalid" };
    }
    try {
        decodeAs(oc.coldVkeyObj, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY);
        decodeAs(oc.signatureObj, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.SIGNATURE);
    } catch (err) {
        return { ok: false, reason: `cold signature invalid: ${reasonOf(err)}` };
    }
    const signed = opcertSigningBytes(oc.kesVkey, oc.counter, oc.kesPeriod);
    const pk = pqColdVkeyBody(oc.coldVkeyObj);
    const sig = decodeAs(oc.signatureObj, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.SIGNATURE).body;
    if (!fnDsa512.verify(pk, signed, sig)) return { ok: false, reason: "cold signature invalid" };
    if (!bytesEqual(oc.kesVkey, input.kesVkey)) return { ok: false, reason: "certificate is for a different KES key" };
    if (input.currentKesPeriod < oc.kesPeriod) {
        return { ok: false, reason: `KES period ${oc.kesPeriod} starts after the current period ${input.currentKesPeriod}` };
    }
    if (input.currentKesPeriod >= oc.kesPeriod + input.maxKesEvolutions) {
        return {
            ok: false,
            reason: `KES key expired: period ${oc.kesPeriod} + ${input.maxKesEvolutions} evolutions <= current ${input.currentKesPeriod}`,
        };
    }
    if (input.lastOnChainCounter != null) {
        if (oc.counter < input.lastOnChainCounter) {
            return { ok: false, reason: `counter ${oc.counter} below last on-chain counter ${input.lastOnChainCounter}` };
        }
        if (oc.counter > input.lastOnChainCounter + 1n) {
            return {
                ok: false,
                reason: `counter ${oc.counter} skips ahead of last on-chain counter ${input.lastOnChainCounter} (must be +1)`,
            };
        }
    }
    return { ok: true, evolution: Number(input.currentKesPeriod - oc.kesPeriod) };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** KES primitive selected by the network gate: default sum6 (0xF101), or hashed compact (0xF102). */
export function pqKesScheme(cfg: Pick<PQConfig, "kesAlgId">): KESPrimitive {
    const alg = cfg.kesAlgId ?? LOCAL_ALG_ID.SUM6KES_FN_DSA_512;
    if (alg === LOCAL_ALG_ID.SUM6KES_FN_DSA_512) return sum6KesFndsa512;
    if (alg === LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512) return hashedCompactSum6KesFndsa512;
    throw new Error(`PQConfig.kesAlgId: unknown KES alg 0x${alg.toString(16)}`);
}

/** Sign a block-header KES object (alg = configured scheme, kind signature). */
export function pqKesSignObject(
    cfg: Pick<PQConfig, "kesAlgId">,
    seed: Uint8Array,
    period: number,
    msg: Uint8Array,
): Uint8Array {
    const scheme = pqKesScheme(cfg);
    return encodeObject(scheme.algId, OBJ_KIND.SIGNATURE, scheme.sign(seed, period, msg));
}

/** Verify a KES signature object against the 32-byte root at `period`; wrong alg/kind fails closed. */
export function pqKesVerifyObject(
    cfg: Pick<PQConfig, "kesAlgId">,
    root: Uint8Array,
    period: number,
    msg: Uint8Array,
    sigObj: Uint8Array,
): boolean {
    const scheme = pqKesScheme(cfg);
    let obj: { body: Uint8Array };
    try {
        obj = decodeAs(sigObj, scheme.algId, OBJ_KIND.SIGNATURE);
    } catch {
        return false;
    }
    return scheme.verify(root, period, msg, obj.body);
}
