import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
    CIP_ALG_ID,
    LOCAL_ALG_ID,
    OBJ_KIND,
    OBJECT_VERSION,
    type PqObjectKind,
} from "./alg";
import {
    decodeAs,
    decodeObject,
    encodeObject,
    isKESSignatureObject,
    isObject,
    isSignatureObject,
    isSignaturePublicKeyObject,
} from "./object";

const hex = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "hex"));
const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const zeros = (n: number): Uint8Array => new Uint8Array(n);

const cip = JSON.parse(
    readFileSync(new URL("./__vectors__/cip0206-test-vectors.json", import.meta.url), "utf8"),
) as {
    encoding: Array<{
        description: string;
        scheme: string;
        algId: number;
        kind: PqObjectKind;
        bodyLength: number;
        object: string;
    }>;
    rejection: Array<{ description: string; object: string; expected: string }>;
};

describe("CIP-0206 versioned object codec", () => {
    test("decodes vector objects and re-encodes byte-identically", () => {
        expect(cip.encoding.length).toBeGreaterThan(0);
        for (const v of cip.encoding) {
            const raw = hex(v.object);
            const obj = decodeObject(raw);
            expect(obj.version).toBe(OBJECT_VERSION);
            expect(obj.algId).toBe(v.algId);
            expect(obj.kind).toBe(v.kind);
            expect(obj.body.length).toBe(v.bodyLength);
            expect(toHex(encodeObject(obj.algId, obj.kind, obj.body))).toBe(v.object);
        }
    });

    test("rejects every CIP-0206 rejection vector", () => {
        expect(cip.rejection.length).toBeGreaterThan(0);
        for (const r of cip.rejection) {
            expect(() => decodeObject(hex(r.object))).toThrow();
            expect(isObject(hex(r.object))).toBe(false);
        }
    });

    test("local ids round-trip (FN-DSA, KES, LaV VRF, VoteList)", () => {
        const cases: Array<[number, PqObjectKind, number]> = [
            [LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY, 897],
            [LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.SIGNATURE, 666],
            [LOCAL_ALG_ID.SUM6KES_FN_DSA_512, OBJ_KIND.PUBLIC_KEY, 32],
            [LOCAL_ALG_ID.SUM6KES_FN_DSA_512, OBJ_KIND.SIGNATURE, 2780],
            [LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512, OBJ_KIND.SIGNATURE, 1755],
            [LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, 6144],
            [LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, 1],
            [LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, 24576],
            [LOCAL_ALG_ID.FN_DSA_512_VOTE_LIST, OBJ_KIND.SIGNATURE, 1],
            [LOCAL_ALG_ID.FN_DSA_512_VOTE_LIST, OBJ_KIND.SIGNATURE, 2 * 1024 * 1024],
        ];
        for (const [algId, kind, len] of cases) {
            const body = zeros(len);
            const enc = encodeObject(algId, kind, body);
            expect(enc.length).toBe(len + 4);
            expect(enc[0]).toBe(OBJECT_VERSION);
            expect(enc[1]).toBe((algId >> 8) & 0xff);
            expect(enc[2]).toBe(algId & 0xff);
            expect(enc[3]).toBe(kind);
            const dec = decodeObject(enc);
            expect(dec.algId).toBe(algId);
            expect(dec.kind).toBe(kind);
            expect(dec.body).toEqual(body);
        }
    });

    test("encode/length bounds are enforced per alg and kind", () => {
        expect(() => encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, zeros(1311))).toThrow();
        expect(() => encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, zeros(1313))).toThrow();
        expect(() => encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.VRF_PROOF, zeros(100))).toThrow();
        expect(() => encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, zeros(0))).toThrow();
        expect(() => encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, zeros(24577))).toThrow();
        expect(() => encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.SIGNATURE, zeros(100))).toThrow();
        expect(() => encodeObject(LOCAL_ALG_ID.FN_DSA_512_VOTE_LIST, OBJ_KIND.SIGNATURE, zeros(0))).toThrow();
        expect(() => encodeObject(LOCAL_ALG_ID.FN_DSA_512_VOTE_LIST, OBJ_KIND.SIGNATURE, zeros(2 * 1024 * 1024 + 1))).toThrow();
        expect(() => encodeObject(0x0000, OBJ_KIND.PUBLIC_KEY, zeros(1))).toThrow();
        expect(() => encodeObject(0x7ffe, OBJ_KIND.PUBLIC_KEY, zeros(1))).toThrow();
    });

    test("decodeAs checks alg and optional kind", () => {
        const pk = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, zeros(1312));
        expect(decodeAs(pk, CIP_ALG_ID.ML_DSA_44).algId).toBe(CIP_ALG_ID.ML_DSA_44);
        expect(decodeAs(pk, CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY).kind).toBe(OBJ_KIND.PUBLIC_KEY);
        expect(() => decodeAs(pk, CIP_ALG_ID.ML_DSA_65)).toThrow();
        expect(() => decodeAs(pk, CIP_ALG_ID.ML_DSA_44, OBJ_KIND.SIGNATURE)).toThrow();
    });

    test("predicates distinguish pk, signature, KES signature, VRF proof", () => {
        const pk = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.PUBLIC_KEY, zeros(1312));
        const sig = encodeObject(CIP_ALG_ID.ML_DSA_44, OBJ_KIND.SIGNATURE, zeros(2420));
        const kesSig = encodeObject(LOCAL_ALG_ID.SUM6KES_FN_DSA_512, OBJ_KIND.SIGNATURE, zeros(2780));
        const vrfProof = encodeObject(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, zeros(100));

        expect(isObject(pk)).toBe(true);
        expect(isObject(sig)).toBe(true);
        expect(isObject(vrfProof)).toBe(true);

        expect(isSignaturePublicKeyObject(pk)).toBe(true);
        expect(isSignatureObject(pk)).toBe(false);
        expect(isKESSignatureObject(pk)).toBe(false);

        expect(isSignatureObject(sig)).toBe(true);
        expect(isSignaturePublicKeyObject(sig)).toBe(false);
        expect(isKESSignatureObject(sig)).toBe(false);

        expect(isSignatureObject(kesSig)).toBe(true);
        expect(isKESSignatureObject(kesSig)).toBe(true);

        expect(isSignatureObject(vrfProof)).toBe(false);
        expect(isSignaturePublicKeyObject(vrfProof)).toBe(false);
        expect(isKESSignatureObject(vrfProof)).toBe(false);

        const bad = hex("010001");
        expect(isObject(bad)).toBe(false);
        expect(isSignatureObject(bad)).toBe(false);
        expect(isSignaturePublicKeyObject(bad)).toBe(false);
        expect(isKESSignatureObject(bad)).toBe(false);
    });
});
