import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Cbor, LazyCborArray } from "@harmoniclabs/cbor";
import { LOCAL_ALG_ID } from "./alg";
import { decodePqHeader, encodePqHeader } from "./header";
import { pqVerifyOpcertAuth, pqVerifyKes, verifyPqHeaderCrypto, type PqOpcertReuseKnown } from "./headerVerify";

/** Real Quantum Dingo devnet headers (captured 2026-12-23 from relay-1.quantum-dingo.uplc.dev, magic 165). */
const fixtures = JSON.parse(readFileSync(new URL("./__vectors__/quantum-dingo/headers.json", import.meta.url), "utf8")) as {
    headers: Array<{ blockNo: number; slot: number; hashHex: string; form: string; headerHex: string }>;
};
const hex = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));
/** the exact header-body bytes (the KES-signed message), first element of [body, signature]. */
const bodyBytesOf = (headerHex: string) => (Cbor.parseLazy(hex(headerHex)) as LazyCborArray).array[0]!;
// devnet genesis: kes hashed-compact, opcertReuse true, vrfParamsSeed d7fe…96ed
const CFG = {
    vrfSeed: hex("d7fef62e08b9884d9a205e1586d5a1e72653e324ed7b2ab55dbefbd8c87796ed"),
    kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512,
    opcertReuse: true,
} as const;
const KES_CFG = { kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512 } as const;

describe("Quantum Dingo devnet headers (D0 fixtures, compact opcert reuse + 10-field body)", () => {
    const decoded = fixtures.headers.map((f) => ({ f, h: decodePqHeader(hex(f.headerHex), KES_CFG) }));

    test("every fixture decodes and re-encodes byte-identically", () => {
        expect(decoded.length).toBe(13);
        for (const { f, h } of decoded) {
            expect(encodePqHeader(h, KES_CFG)).toEqual(hex(f.headerHex));
            expect(h.body.blockNumber).toBe(BigInt(f.blockNo));
            expect(Number(h.body.slot)).toBe(f.slot);
            expect(h.body.leiosFields).toBe(false);
        }
    });

    test("issuer is the 28-byte pool hash; auth is intro (block 0, 63) or reuse (everything else)", () => {
        for (const { f, h } of decoded) {
            expect(h.body.issuerPubKey.length).toBe(28);
            expect(h.body.opCert.compact).toBe(true);
            if (f.form === "compact-intro") {
                expect(h.body.opCert.signature).not.toBeNull();
                expect(h.body.opCert.coldVkey).toBeDefined();
            } else {
                expect(h.body.opCert.signature).toBeNull();
            }
        }
        expect(decoded.filter((d) => d.f.form === "compact-intro").map((d) => d.f.blockNo)).toEqual([0, 63]);
    });

    test("introduction header passes cold-key auth + KES; its cold key hashes to the issuer", () => {
        const intro = decoded.find((d) => d.f.blockNo === 0)!;
        const auth = pqVerifyOpcertAuth(true, intro.h.body.issuerPubKey, intro.h.body.opCert);
        expect(auth).toEqual({ ok: true, introduced: true });
        expect(pqVerifyKes(CFG, bodyBytesOf(fixtures.headers[0]!.headerHex), intro.h, BigInt(intro.f.slot), 129600n, 62n)).toBe(true);
        // the wrong network setting rejects the wire form (gouroboros ErrOpCertReuseForm)
        expect(pqVerifyOpcertAuth(false, intro.h.body.issuerPubKey, intro.h.body.opCert)).toEqual({ ok: false, introduced: false });
    });

    test("reuse headers pass opcert only through the ancestor lookup (fail closed without it)", () => {
        const reuse = decoded.find((d) => d.f.blockNo === 1)!;
        expect(pqVerifyOpcertAuth(true, reuse.h.body.issuerPubKey, reuse.h.body.opCert)).toEqual({ ok: true, introduced: false });
        const introCert = decoded.find((d) => d.f.blockNo === 0)!.h.body.opCert;
        const sameCert = Buffer.from(reuse.h.body.issuerPubKey).equals(Buffer.from(decoded.find((d) => d.f.blockNo === 0)!.h.body.issuerPubKey))
            && Buffer.from(reuse.h.body.opCert.kesPubKey).equals(Buffer.from(introCert.kesPubKey))
            && reuse.h.body.opCert.sequenceNumber === introCert.sequenceNumber
            && reuse.h.body.opCert.kesPeriod === introCert.kesPeriod;
        expect(sameCert).toBe(true);
        const known: PqOpcertReuseKnown = (q) => Buffer.from(q.poolHash, "hex").equals(Buffer.from(reuse.h.body.issuerPubKey))
            && Buffer.from(q.hotVkey, "hex").equals(Buffer.from(reuse.h.body.opCert.kesPubKey))
            && q.counter === reuse.h.body.opCert.sequenceNumber && q.kesPeriod === reuse.h.body.opCert.kesPeriod;
        // reuse valid with the lookup; fails closed without
        expect(pqVerifyKes(CFG, bodyBytesOf(fixtures.headers[1]!.headerHex), reuse.h, BigInt(reuse.f.slot), 129600n, 62n)).toBe(true);
        const withLookup = verifyPqHeaderCrypto(CFG, reuse.h, bodyBytesOf(fixtures.headers[1]!.headerHex), {
            vrfInput: new Uint8Array(32), slot: BigInt(reuse.f.slot), slotsPerKesPeriod: 129600n, maxKesEvolutions: 62n, opcertReuseKnown: known,
        });
        expect(withLookup.opcert).toBe(true);
        expect(withLookup.reused).toBe(true);
        expect(withLookup.kes).toBe(true);
        const without = verifyPqHeaderCrypto(CFG, reuse.h, bodyBytesOf(fixtures.headers[1]!.headerHex), {
            vrfInput: new Uint8Array(32), slot: BigInt(reuse.f.slot), slotsPerKesPeriod: 129600n, maxKesEvolutions: 62n,
        });
        expect(without.opcert).toBe(false);
    });
});
