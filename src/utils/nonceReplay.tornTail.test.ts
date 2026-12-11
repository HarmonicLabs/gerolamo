/**
 * A torn chunk tail (duplicate or orphan entries at one slot below the immutable tip) must not
 * change the derived epoch nonce: the replay walks the selected chain by prevHash
 * (selectedChainFromTip), so non-canonical entries are never folded. Mainnet epoch 673,
 * 2026-12-11: folding one orphan block shifted the evolving nonce at the 672 boundary and every
 * epoch-673 header failed its VRF check.
 */
import { describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { setEpochNetwork } from "./epochFromSlotCalculations";
import { NonceEvolver } from "./nonceEvolver";
import { selectedChainFromTip, setSelectedTipHash } from "../storage/blockReads";

const bytes32 = (seed: number) => { const b = new Uint8Array(32); b.fill(seed); return b; };
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** The block nonce per header hash (the evolver input this test controls). */
const nonceOf = new Map<string, Uint8Array>();

/** A disk-shaped block: [era, [header, body, extra]], header = [body[blockNo, slot, prev, vrf], sig]. */
function mkBlock(blockNo: number, slot: number, prev: Uint8Array, nonceSeed: number) {
    const headerBody = new CborArray([new CborUInt(blockNo), new CborUInt(slot), new CborBytes(prev), new CborBytes(bytes32(0xaa))]);
    const header = new CborArray([headerBody, new CborBytes(new Uint8Array(64))]);
    const inner = new CborArray([header, new CborBytes(new Uint8Array(4)), new CborBytes(new Uint8Array(4))]);
    const bytes = Cbor.encode(new CborArray([new CborUInt(7), inner]));
    const hash = blake2b_256(Cbor.encode(header));
    nonceOf.set(hex(hash), bytes32(nonceSeed));
    return { slot, blockNo, bytes, hash, prevHash: prev };
}

function record(b: ReturnType<typeof mkBlock>, immutable: boolean) {
    return { slot: b.slot, hash: b.hash, bytes: b.bytes, headerOffset: 0, headerSize: 0, prevHash: b.prevHash, immutable };
}

function mkStore(volatileChain: ReturnType<typeof mkBlock>[], chunkTail: ReturnType<typeof mkBlock>[]) {
    const volatileMap = new Map<string, ReturnType<typeof mkBlock>>();
    for (const b of volatileChain) volatileMap.set(hex(b.hash), b);
    const all = new Map<string, ReturnType<typeof mkBlock>>();
    for (const b of [...volatileChain, ...chunkTail]) all.set(hex(b.hash), b);
    return {
        k: 2160,
        volatileChain: (tipHash: Uint8Array) => {
            const out: any[] = [];
            let cur = volatileMap.get(hex(tipHash));
            while (cur) { out.push(record(cur, false)); cur = volatileMap.get(hex(cur.prevHash)); }
            return out;
        },
        byHash: async (h: Uint8Array) => {
            const b = all.get(hex(h));
            return b ? record(b, !volatileMap.has(hex(b.hash))) : null;
        },
        immutableTip: async () => (chunkTail.length ? record(chunkTail[chunkTail.length - 1]!, true) : null),
        /** What the old slot iteration saw: every chunk entry, damaged ones included. */
        chunks: { iterate: async function* (_from: number, _to: number) { for (const b of chunkTail) yield record(b, true); } },
    } as any;
}

function fold(entries: Array<{ slot: number; bnonce: Uint8Array }>) {
    const genesis: any = { securityParam: 2160, activeSlotsCoeff: 0.05, epochLength: 432000, network: "preprod" };
    const ev = new NonceEvolver(genesis);
    ev.bootstrap(4, "00".repeat(32)); // preprod's first Shelley epoch: slots 86400..518399
    for (const e of entries) ev.processBlock(BigInt(e.slot), e.bnonce, null);
    return ev.snapshot();
}

async function replay(store: any): Promise<Array<{ slot: number; bnonce: Uint8Array }>> {
    const entries: Array<{ slot: number; bnonce: Uint8Array }> = [];
    for await (const b of selectedChainFromTip(store, 0)) entries.push({ slot: b.slot, bnonce: nonceOf.get(hex(b.hash))! });
    return entries.reverse();
}

describe("nonce replay over a torn chunk tail", () => {
    setEpochNetwork("preprod");
    const gen = bytes32(0xaa);
    const b1 = mkBlock(1, 100_000, gen, 0x11);
    const b2 = mkBlock(2, 100_020, b1.hash, 0x12);
    const b3 = mkBlock(3, 100_040, b2.hash, 0x13);
    const b4 = mkBlock(4, 100_060, b3.hash, 0x14);
    const b5 = mkBlock(5, 100_080, b4.hash, 0x15);
    const b6 = mkBlock(6, 100_100, b5.hash, 0x16);
    // The damaged tail: the duplicate is the same block again; the orphan is a different block at
    // b2's slot with its own nonce (mainnet shape: zero-length entry, duplicate, orphan).
    const duplicate = b2;
    const orphan = mkBlock(2, 100_020, gen, 0x99);
    const cleanStore = mkStore([b6, b5, b4, b3], [b1, b2]);
    const tornStore = mkStore([b6, b5, b4, b3], [b1, duplicate, orphan, b2]);

    test("the prevHash walk folds the same nonce with and without the damaged entries", async () => {
        setSelectedTipHash(b6.hash);
        const clean = fold(await replay(cleanStore));
        const torn = fold(await replay(tornStore));
        expect(torn.etaVHex).toBe(clean.etaVHex);
        expect(torn.etaCHex).toBe(clean.etaCHex);
    });

    test("the old slot iteration would have folded the orphan and changed the nonce", async () => {
        setSelectedTipHash(b6.hash);
        const clean = fold(await replay(cleanStore));
        const oldStyle = [b1, duplicate, orphan, b2, b3, b4, b5, b6].map((b) => ({ slot: b.slot, bnonce: nonceOf.get(hex(b.hash))! }));
        expect(fold(oldStyle).etaVHex).not.toBe(clean.etaVHex);
    });
});
