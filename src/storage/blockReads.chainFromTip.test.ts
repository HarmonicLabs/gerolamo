/**
 * selectedChainFromTip: the chain walked down by prevHash, so a damaged chunk tail (duplicate or
 * orphan entries at one slot) can never be folded into the epoch nonce replay.
 */
import { describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborUInt } from "@harmoniclabs/cbor";
import { blake2b_256 } from "@harmoniclabs/crypto";
import { selectedChainFromTip, setSelectedTipHash } from "./blockReads";

const bytes32 = (seed: number) => { const b = new Uint8Array(32); b.fill(seed); return b; };

/** A disk-shaped block: [era, [header, body, extra]], header = [body[bno, slot, prev, …], sig]. */
function mkBlock(blockNo: number, slot: number, prev: Uint8Array) {
    const headerBody = new CborArray([new CborUInt(blockNo), new CborUInt(slot), new CborBytes(prev), new CborBytes(bytes32(0xaa))]);
    const header = new CborArray([headerBody, new CborBytes(new Uint8Array(64))]);
    const inner = new CborArray([header, new CborBytes(new Uint8Array(4)), new CborBytes(new Uint8Array(4))]);
    const disk = new CborArray([new CborUInt(7), inner]);
    return { slot, blockNo, bytes: Cbor.encode(disk), hash: blake2b_256(Cbor.encode(header)), prevHash: prev };
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

function mkStore(volatileChain: ReturnType<typeof mkBlock>[], chunks: ReturnType<typeof mkBlock>[]) {
    const byHash = new Map<string, any>();
    for (const b of [...volatileChain, ...chunks]) byHash.set(hex(b.hash), b);
    const rec = (b: any, immutable: boolean) => ({ slot: b.slot, hash: b.hash, bytes: b.bytes, headerOffset: 0, headerSize: 0, immutable });
    return {
        k: 2160,
        volatileChain: (tipHash: Uint8Array) => {
            const out: any[] = [];
            let cur = byHash.get(hex(tipHash));
            while (cur) { out.push(cur); cur = byHash.get(hex(cur.prevHash)); }
            return out.map((b) => ({ ...b, headerOffset: 0, headerSize: 0 }));
        },
        byHash: async (h: Uint8Array) => { const b = byHash.get(hex(h)); return b ? rec(b, chunks.includes(b)) : null; },
        immutableTip: async () => (chunks.length ? rec(chunks[chunks.length - 1], true) : null),
        volatile: { all: () => volatileChain.map((b) => ({ ...b, headerOffset: 0, headerSize: 0 })), get: (h: Uint8Array) => byHash.get(hex(h)) },
    } as any;
}

describe("selectedChainFromTip", () => {
    const h0 = bytes32(0xc0);
    const c0 = mkBlock(1, 0, h0);
    const v1 = mkBlock(2, 10, c0.hash);
    const v2 = mkBlock(3, 20, v1.hash);
    const v3 = mkBlock(4, 30, v2.hash);
    // A damaged chunk tail: a duplicate and an orphan at a slot BELOW the immutable tip. Old
    // selectedChain's slot iteration yielded these; the prevHash walk must never see them.
    const duplicate = { ...v2, slot: 20 };
    const orphan = mkBlock(2, 15, bytes32(0xdd));
    const store = mkStore([v3, v2, v1], [c0]);
    (store as any).chunks = { iterate: async function* () { yield duplicate; yield orphan; yield c0; } };

    test("walks the tip down through volatile and chunk blocks by prevHash", async () => {
        setSelectedTipHash(v3.hash);
        const got: number[] = [];
        for await (const b of selectedChainFromTip(store, 0)) got.push(b.slot);
        expect(got).toEqual([30, 20, 10, 0]);
    });

    test("stops at minSlot", async () => {
        setSelectedTipHash(v3.hash);
        const got: number[] = [];
        for await (const b of selectedChainFromTip(store, 15)) got.push(b.slot);
        expect(got).toEqual([30, 20]);
    });

    test("a self-referencing prevHash cannot loop the walk", async () => {
        const loopBlock = mkBlock(9, 40, bytes32(0xee));
        const loopStore = mkStore([loopBlock], []);
        (loopStore as any).byHash = async () => ({ slot: 40, hash: loopBlock.hash, bytes: loopBlock.bytes, headerOffset: 0, headerSize: 0, immutable: true });
        (loopStore as any).volatileChain = () => [{ ...loopBlock, headerOffset: 0, headerSize: 0 }];
        setSelectedTipHash(loopBlock.hash);
        const got: number[] = [];
        for await (const b of selectedChainFromTip(loopStore, 0)) got.push(b.slot);
        expect(got.length).toBeLessThan(5);
    });
});
