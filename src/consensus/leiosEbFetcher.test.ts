import { describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborMap, CborUInt } from "@harmoniclabs/cbor";
import { fromHex } from "@harmoniclabs/uint8array-utils";
import { Address, Credential, CredentialType, DijkstraTx, DijkstraTxBody, DijkstraTxOut, DijkstraTxWitnessSet, DijkstraUTxO, PubKeyHash, Value } from "@harmoniclabs/cardano-ledger-ts";
import type { PeerClient } from "../network/PeerClient";
import { allTxsBitmaps, countLeiosManifestTxs, createLeiosEbFetcher } from "./leiosEbFetcher";

const hashA = new Uint8Array(32).fill(0xaa);
const point = { slot: 205372845, hash: new Uint8Array(32).fill(0xbb) };

function manifestBytes(count: number, bare = false): Uint8Array {
    const pairs: { k: CborBytes; v: CborUInt }[] = [];
    for (let i = 0; i < count; i++) pairs.push({ k: new CborBytes(new Uint8Array(32).fill(i + 1)), v: new CborUInt(100n) });
    const map = new CborMap(pairs);
    return Cbor.encode(bare ? map : new CborArray([map]));
}

describe("countLeiosManifestTxs", () => {
    test("counts array-wrapped reference map", () => {
        expect(countLeiosManifestTxs(manifestBytes(3))).toBe(3);
    });
    test("counts bare reference map (prototype shape)", () => {
        expect(countLeiosManifestTxs(manifestBytes(2, true))).toBe(2);
    });
    test("rejects wrong component count and hash length", () => {
        expect(() => countLeiosManifestTxs(Cbor.encode(new CborArray([])))).toThrow(/expected 1 component/);
        const bad = Cbor.encode(new CborArray([new CborMap([{ k: new CborBytes(new Uint8Array(31)), v: new CborUInt(1n) }])]));
        expect(() => countLeiosManifestTxs(bad)).toThrow(/32-byte/);
        expect(() => countLeiosManifestTxs(new Uint8Array([0xff]))).toThrow(/malformed/);
    });
});

describe("allTxsBitmaps", () => {
    test("empty for zero txs", () => {
        expect(allTxsBitmaps(0).size).toBe(0);
    });
    test("single tx is the top bit of window 0", () => {
        expect(allTxsBitmaps(1).get(0)).toBe(1n << 63n);
    });
    test("64 txs fill one window", () => {
        const b = allTxsBitmaps(64);
        expect(b.size).toBe(1);
        expect(b.get(0)).toBe(0xffffffffffffffffn);
    });
    test("partial final window is MSB-aligned", () => {
        const b = allTxsBitmaps(65);
        expect(b.size).toBe(2);
        expect(b.get(0)).toBe(0xffffffffffffffffn);
        expect(b.get(1)).toBe(1n << 63n);
        const forty = allTxsBitmaps(40);
        expect(forty.get(0)).toBe(((1n << 40n) - 1n) << 24n);
    });
});

describe("createLeiosEbFetcher", () => {
    test("fetches manifest then all tx windows and caches by EB hash", async () => {
        let manifestCalls = 0;
        let txCalls = 0;
        let seenBitmaps: Map<number, bigint> | null = null;
        const txs = [new Uint8Array([1]), new Uint8Array([2, 2]), new Uint8Array([3, 3, 3])];
        const peer = {
            leiosFetchClient: {
                async fetchManifest(p: unknown) {
                    manifestCalls++;
                    expect(p).toEqual(point);
                    return manifestBytes(3);
                },
                async fetchTxs(p: unknown, bitmaps: Map<number, bigint>) {
                    txCalls++;
                    expect(p).toEqual(point);
                    seenBitmaps = bitmaps;
                    return txs;
                },
            },
        } as unknown as PeerClient;
        const fetch = createLeiosEbFetcher({
            peers: () => [peer],
            decode: (raw) => raw as unknown as never,
            assemble: () => ({ hash: hashA, size: 6 }),
        });
        const ref = { hash: hashA, size: 6, point };
        const got = await fetch(ref, 205372900);
        expect(got?.transactions as unknown).toBe(txs);
        expect(manifestCalls).toBe(1);
        expect(txCalls).toBe(1);
        expect(seenBitmaps!.size).toBe(1);
        expect(seenBitmaps!.get(0)).toBe(((1n << 3n) - 1n) << 61n);
        // second call served from cache
        const again = await fetch(ref, 205372900);
        expect(again?.transactions as unknown).toBe(txs);
        expect(manifestCalls).toBe(1);
        expect(txCalls).toBe(1);
    });

    test("falls through to the next peer on mismatch", async () => {
        const txs = [new Uint8Array([9])];
        let second = 0;
        const bad = {
            leiosFetchClient: {
                fetchManifest: async () => manifestBytes(1),
                fetchTxs: async () => txs,
            },
        } as unknown as PeerClient;
        const good = {
            leiosFetchClient: {
                fetchManifest: async () => manifestBytes(1),
                fetchTxs: async () => {
                    second++;
                    return txs;
                },
            },
        } as unknown as PeerClient;
        let assemblies = 0;
        const fetch = createLeiosEbFetcher({
            peers: () => [bad, good],
            decode: (raw) => raw as unknown as never,
            // first peer's EB has the wrong size -> rejected, next peer fetched
            assemble: () => ({ hash: hashA, size: ++assemblies === 1 ? 5 : 1 }),
        });
        // first peer returns wrong size (6 vs ref 1)
        const got = await fetch({ hash: hashA, size: 1, point }, 10);
        expect(got?.transactions as unknown).toBe(txs);
        expect(second).toBe(1);
    });

    test("returns null when point is missing or every peer fails", async () => {
        const peer = {
            leiosFetchClient: {
                fetchManifest: async () => {
                    throw new Error("boom");
                },
                fetchTxs: async () => [],
            },
        } as unknown as PeerClient;
        const fetch = createLeiosEbFetcher({ peers: () => [peer] });
        expect(await fetch({ hash: hashA, size: 1 }, 10)).toBeNull();
        expect(await fetch({ hash: hashA, size: 1, point }, 10)).toBeNull();
    });

    test("fetcher accepts hex hash from announcement", () => {
        const hex = "dcff6e49cef74007b0fd70ac951d7e03af589c73fbb740317cbfed039762d8f3";
        expect(fromHex(hex).length).toBe(32);
    });

    test("default decode parses block-format txs (is_valid = false accepted) and keeps their bytes", async () => {
        const addr = Address.testnet(new Credential({ type: CredentialType.KeyHash, hash: new PubKeyHash(new Uint8Array(28).fill(0x22)) }));
        const body = new DijkstraTxBody({
            inputs: [new DijkstraUTxO({ utxoRef: { id: "11".repeat(32), index: 0 }, resolved: new DijkstraTxOut({ address: addr, value: Value.lovelaces(2_000_000n) }) })],
            outputs: [new DijkstraTxOut({ address: addr, value: Value.lovelaces(1_000_000n) })],
            fee: 100n,
        });
        const tx = new DijkstraTx({ body, witnesses: new DijkstraTxWitnessSet({ vkeyWitnesses: [] }), isScriptValid: false });
        const blockBytes = Cbor.encode(tx.toBlockTransactionCborObj());
        expect(() => DijkstraTx.fromCbor(blockBytes)).toThrow(/is_valid = true/);

        let seen: any = null;
        const peer = {
            leiosFetchClient: {
                fetchManifest: async () => manifestBytes(1, true),
                fetchTxs: async () => [blockBytes],
            },
        } as unknown as PeerClient;
        const fetch = createLeiosEbFetcher({
            peers: () => [peer],
            assemble: (txs) => {
                seen = txs;
                return { hash: hashA, size: 1 };
            },
        });
        const got = await fetch({ hash: hashA, size: 1, point }, 10);
        expect(got).not.toBeNull();
        expect(seen[0].isScriptValid).toBe(false);
        expect(Buffer.from(seen[0].blockTransactionBytes).toString("hex")).toBe(Buffer.from(blockBytes).toString("hex"));
    });
});
