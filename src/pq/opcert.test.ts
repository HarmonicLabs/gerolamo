import { describe, expect, test } from "bun:test";
import { LOCAL_ALG_ID, OBJ_KIND } from "./alg";
import { decodeAs, decodeObject } from "./object";
import { CLASSICAL_PQ_CONFIG } from "./config";
import {
    pqCheckOpcert,
    pqColdVkeyBody,
    pqGenerateColdKey,
    pqKesScheme,
    pqKesSignObject,
    pqKesVerifyObject,
    pqSignOpcert,
} from "./opcert";

const cobbleSeed = (b: number): Uint8Array => new Uint8Array(32).fill(b);

describe("PQ opcert + KES scheme helpers", () => {
    const cold = pqGenerateColdKey(cobbleSeed(0x11));
    const kesSeed = cobbleSeed(0x22);
    const sum6 = pqKesScheme({ kesAlgId: LOCAL_ALG_ID.SUM6KES_FN_DSA_512 });
    const hashed = pqKesScheme({ kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512 });
    const kesRoot = sum6.publicKey(kesSeed);

    test("cold key is an FN-DSA-512 public-key object (897 B body)", () => {
        expect(cold.pkBody.length).toBe(897);
        expect(cold.vkeyObj.length).toBe(897 + 4);
        const obj = decodeAs(cold.vkeyObj, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY);
        expect(obj.body.length).toBe(897);
        expect(pqColdVkeyBody(cold.vkeyObj)).toEqual(cold.pkBody);
    });

    test("issue + check opcert round-trip", () => {
        const oc = pqSignOpcert(kesRoot, 1n, 5n, cold);
        expect(oc.signatureObj.length).toBe(666 + 4);
        const so = decodeAs(oc.signatureObj, LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.SIGNATURE);
        expect(so.kind).toBe(OBJ_KIND.SIGNATURE);
        expect(so.body.length).toBe(666);

        const base = { maxKesEvolutions: 62n, lastOnChainCounter: null, kesVkey: kesRoot };
        expect(pqCheckOpcert(oc, { ...base, currentKesPeriod: 5n })).toEqual({ ok: true, evolution: 0 });
        expect(pqCheckOpcert(oc, { ...base, currentKesPeriod: 37n })).toEqual({ ok: true, evolution: 32 });
        expect(pqCheckOpcert(oc, { ...base, currentKesPeriod: 4n })).toMatchObject({ ok: false });
        expect(pqCheckOpcert(oc, { ...base, currentKesPeriod: 5n + 62n })).toMatchObject({
            ok: false,
            reason: expect.stringContaining("expired"),
        });
        expect(pqCheckOpcert(oc, { ...base, currentKesPeriod: 5n + 61n })).toEqual({ ok: true, evolution: 61 });
    });

    test("counter progression mirrors classical rules", () => {
        const oc0 = pqSignOpcert(kesRoot, 0n, 5n, cold);
        const base = { maxKesEvolutions: 62n, currentKesPeriod: 5n, kesVkey: kesRoot };
        expect(pqCheckOpcert(oc0, { ...base, lastOnChainCounter: null })).toMatchObject({ ok: true });
        expect(pqCheckOpcert(oc0, { ...base, lastOnChainCounter: 0n })).toMatchObject({ ok: true });
        expect(pqCheckOpcert(oc0, { ...base, lastOnChainCounter: 1n })).toMatchObject({
            ok: false,
            reason: expect.stringContaining("below"),
        });
        const oc2 = pqSignOpcert(kesRoot, 2n, 5n, cold);
        expect(pqCheckOpcert(oc2, { ...base, lastOnChainCounter: 0n })).toMatchObject({
            ok: false,
            reason: expect.stringContaining("skips ahead"),
        });
    });

    test("tampered signature / wrong KES key / missing pieces fail", () => {
        const oc = pqSignOpcert(kesRoot, 1n, 5n, cold);
        const bad = Uint8Array.from(oc.signatureObj);
        bad[bad.length - 1] ^= 0x01;
        expect(pqCheckOpcert({ ...oc, signatureObj: bad }, {
            maxKesEvolutions: 62n, currentKesPeriod: 5n, lastOnChainCounter: null, kesVkey: kesRoot,
        })).toMatchObject({ ok: false, reason: "cold signature invalid" });

        expect(pqCheckOpcert(oc, {
            maxKesEvolutions: 62n, currentKesPeriod: 5n, lastOnChainCounter: null, kesVkey: sum6.publicKey(cobbleSeed(0x33)),
        })).toMatchObject({ ok: false, reason: "certificate is for a different KES key" });

        expect(pqCheckOpcert({ ...oc, signatureObj: new Uint8Array(64) }, {
            maxKesEvolutions: 62n, currentKesPeriod: 5n, lastOnChainCounter: null, kesVkey: kesRoot,
        })).toMatchObject({ ok: false });
        expect(pqCheckOpcert({ ...oc, coldVkeyObj: new Uint8Array(0) }, {
            maxKesEvolutions: 62n, currentKesPeriod: 5n, lastOnChainCounter: null, kesVkey: kesRoot,
        })).toMatchObject({ ok: false });
    });

    test("KES object sign/verify per configured scheme (sum6 + hashed compact)", () => {
        const msg = new TextEncoder().encode("header body bytes");
        for (const [cfg, scheme, sigBodyLen] of [
            [{ kesAlgId: LOCAL_ALG_ID.SUM6KES_FN_DSA_512 }, sum6, 2780],
            [{ kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512 }, hashed, 1755],
            [{ kesAlgId: null }, sum6, 2780],
        ] as const) {
            const root = scheme.publicKey(kesSeed);
            expect(root.length).toBe(32);
            for (const period of [0, 5, 33, 63]) {
                const sigObj = pqKesSignObject(cfg, kesSeed, period, msg);
                expect(sigObj.length).toBe(4 + sigBodyLen);
                const obj = decodeObject(sigObj);
                expect(obj.algId).toBe(scheme.algId);
                expect(obj.kind).toBe(OBJ_KIND.SIGNATURE);
                expect(pqKesVerifyObject(cfg, root, period, msg, sigObj)).toBe(true);
                expect(pqKesVerifyObject(cfg, root, period + 1, msg, sigObj)).toBe(false);
            }
            expect(() => pqKesSignObject(cfg, kesSeed, 64, msg)).toThrow(); // max period is 63 (2^6)
        }
    });

    test("KES objects are rejected across schemes or as raw Ed25519 / malformed", () => {
        const msg = new TextEncoder().encode("x");
        const sum6Cfg = { kesAlgId: LOCAL_ALG_ID.SUM6KES_FN_DSA_512 };
        const hashedCfg = { kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512 };
        const sum6Root = sum6.publicKey(kesSeed);
        const sum6Sig = pqKesSignObject(sum6Cfg, kesSeed, 1, msg);
        expect(pqKesVerifyObject(sum6Cfg, sum6Root, 1, msg, sum6Sig)).toBe(true);
        // same object bytes presented as the hashed-compact scheme -> alg mismatch
        expect(pqKesVerifyObject(hashedCfg, sum6Root, 1, msg, sum6Sig)).toBe(false);
        // classical Ed25519 signature (64 raw bytes) is not a PQ object
        expect(pqKesVerifyObject(sum6Cfg, sum6Root, 1, msg, new Uint8Array(64))).toBe(false);
        expect(pqKesVerifyObject(sum6Cfg, sum6Root, 1, msg, new Uint8Array(0))).toBe(false);
        expect(() => pqKesScheme({ kesAlgId: 0x1234 })).toThrow();
    });

    test("classical PQ config has no PQ KES but helper defaults to sum6", () => {
        expect(CLASSICAL_PQ_CONFIG.enabled).toBe(false);
        expect(CLASSICAL_PQ_CONFIG.kesAlgId).toBeNull();
        expect(pqKesScheme(CLASSICAL_PQ_CONFIG).algId).toBe(LOCAL_ALG_ID.SUM6KES_FN_DSA_512);
    });
});
