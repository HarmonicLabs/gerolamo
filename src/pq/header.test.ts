import { describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborSimple, CborUInt } from "@harmoniclabs/cbor";
import { LOCAL_ALG_ID, OBJ_KIND } from "./alg";
import { encodeObject } from "./object";
import {
    decodePqHeader,
    encodePqHeader,
    encodePqHeaderBody,
    PQ_VRF_OUTPUT_SIZE,
    type PqHeader,
    type PqHeaderBody,
} from "./header";

const zeros = (n: number) => new Uint8Array(n);
const obj = (alg: number, kind: number, len: number) => encodeObject(alg, kind, zeros(len));

const SUM6_KES_SIG = () => obj(LOCAL_ALG_ID.SUM6KES_FN_DSA_512, OBJ_KIND.SIGNATURE, 2780);
const HASHED_KES_SIG = () => obj(LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512, OBJ_KIND.SIGNATURE, 1755);

const body = (over: Partial<PqHeaderBody> = {}): PqHeaderBody => ({
    blockNumber: 10n,
    slot: 1000n,
    prevHash: new Uint8Array(32).fill(0xaa),
    issuerPubKey: obj(LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY, 897),
    vrfPubKey: obj(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, 6144),
    vrfResult: { proofHash: zeros(PQ_VRF_OUTPUT_SIZE), proof: obj(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, 1024) },
    blockBodySize: 0,
    blockBodyHash: new Uint8Array(32).fill(0xbb),
    opCert: {
        kesPubKey: new Uint8Array(32).fill(0xcc),
        sequenceNumber: 0n,
        kesPeriod: 7n,
        signature: obj(LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.SIGNATURE, 666),
    },
    protocolVersion: { major: 12, minor: 0 },
    leiosCertified: false,
    ebAnnouncement: null,
    ...over,
});

const header = (over: Partial<PqHeaderBody> = {}, kesSignature = SUM6_KES_SIG()): PqHeader => ({
    body: body(over),
    kesSignature,
});

describe("PQ Dijkstra header codec", () => {
    test("encode -> decode -> encode round-trips byte for byte", () => {
        const h = header();
        const bytes = encodePqHeader(h);
        const decoded = decodePqHeader(bytes);
        expect(decoded.body).toEqual(h.body);
        expect(decoded.kesSignature).toEqual(h.kesSignature);
        expect(encodePqHeader(decoded)).toEqual(bytes);
        expect(encodePqHeaderBody(decoded.body)).toEqual(encodePqHeaderBody(h.body));
    });

    test("accepts the hashed compact KES scheme when the gate names it", () => {
        const h = header({}, HASHED_KES_SIG());
        const bytes = encodePqHeader(h, { kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512 });
        const decoded = decodePqHeader(bytes, { kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512 });
        expect(decoded).toEqual(h);
    });

    test("null prev_hash and an EB announcement are both carried", () => {
        const h = header({
            prevHash: null,
            leiosCertified: true,
            ebAnnouncement: { hash: new Uint8Array(32).fill(1), size: 4096 },
        });
        expect(decodePqHeader(encodePqHeader(h))).toEqual(h);
    });

    test("classical 10-field body is rejected", () => {
        const tenFields = Cbor.encode(new CborArray([
            new CborUInt(1n),
            new CborUInt(1n),
            new CborBytes(new Uint8Array(32)),
            new CborBytes(new Uint8Array(32)), // 32-byte classical issuer vkey
            new CborBytes(new Uint8Array(32)),
            new CborArray([new CborBytes(new Uint8Array(64)), new CborBytes(new Uint8Array(80))]),
            new CborUInt(0n),
            new CborBytes(new Uint8Array(32)),
            new CborArray([new CborBytes(new Uint8Array(32)), new CborUInt(0n), new CborUInt(0n), new CborBytes(new Uint8Array(64))]),
            new CborArray([new CborUInt(12n), new CborUInt(0n)]),
        ]));
        const raw = Cbor.encode(new CborArray([Cbor.parse(tenFields), new CborBytes(SUM6_KES_SIG())]));
        expect(() => decodePqHeader(raw)).toThrow(/cold_signature/);
    });

    test("rejects classical or malformed field values", () => {
        const rawWith = (b: PqHeaderBody) => Cbor.encode(new CborArray([
            Cbor.parse(encodePqHeaderBody(b)),
            new CborBytes(SUM6_KES_SIG()),
        ]));
        expect(() => decodePqHeader(rawWith(body({ issuerPubKey: new Uint8Array(32) })))).toThrow(/issuer_vkey/);
        expect(() => decodePqHeader(rawWith(body({ vrfPubKey: obj(LOCAL_ALG_ID.FN_DSA_512, OBJ_KIND.PUBLIC_KEY, 897) })))).toThrow();
        expect(() => decodePqHeader(rawWith(body({
            vrfResult: { proofHash: zeros(64), proof: obj(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.VRF_PROOF, 1024) },
        })))).toThrow(/128/);
        expect(() => decodePqHeader(rawWith(body({
            vrfResult: { proofHash: zeros(128), proof: obj(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, 6144) },
        })))).toThrow();
        expect(() => decodePqHeader(rawWith(body({
            opCert: {
                kesPubKey: new Uint8Array(32),
                sequenceNumber: 0n,
                kesPeriod: 0n,
                signature: new Uint8Array(64),
            },
        })))).toThrow(/cold_signature/);
        expect(() => decodePqHeader(rawWith(body({
            ebAnnouncement: { hash: new Uint8Array(16), size: 0 },
        })))).toThrow(/eb_references_announcement\.hash/);
    });

    test("wrong KES scheme or wrong object kind fails closed", () => {
        const h = header({}, HASHED_KES_SIG());
        const hashedCfg = { kesAlgId: LOCAL_ALG_ID.HASHED_COMPACT_SUM6KES_FN_DSA_512 };
        const bytes = encodePqHeader(h, hashedCfg);
        expect(() => decodePqHeader(bytes)).toThrow(); // defaults to sum6
        expect(() => decodePqHeader(bytes, { kesAlgId: LOCAL_ALG_ID.SUM6KES_FN_DSA_512 })).toThrow();
        expect(decodePqHeader(bytes, hashedCfg).body).toEqual(h.body);
        expect(() => decodePqHeader(encodePqHeader(header()), hashedCfg)).toThrow();

        // KES signature that is not an object at all (classical 448-byte signature)
        const classicalSig = Cbor.encode(new CborArray([
            Cbor.parse(encodePqHeaderBody(body())),
            new CborBytes(new Uint8Array(448)),
        ]));
        expect(() => decodePqHeader(classicalSig)).toThrow();

        // body with the classical opcert signature length
        const sig = header();
        const raw = Cbor.encode(new CborArray([
            Cbor.parse(encodePqHeaderBody(sig.body)),
            new CborBytes(obj(LOCAL_ALG_ID.LAV_128_FS, OBJ_KIND.PUBLIC_KEY, 6144)),
        ]));
        expect(() => decodePqHeader(raw)).toThrow();
    });
});
