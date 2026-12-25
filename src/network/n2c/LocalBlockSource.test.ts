import { describe, expect, test } from "bun:test";
import { Cbor, CborArray, CborBytes, CborTag, CborUInt } from "@harmoniclabs/cbor";
import { ChainPoint } from "@harmoniclabs/ouroboros-miniprotocols-ts";
import type { BlockRecord, BlockStore } from "../../storage/blockStore";
import { ChunkRelayChainStore } from "../n2n/ChunkRelayChainStore";
import { LocalBlockSource } from "./LocalBlockSource";

const H = (n: number) => new Uint8Array(32).fill(n);

/** A Shelley-era block `[era, [header, body]]` with block_no, slot and prev hash in the header. */
function blockBytes(slot: number, blockNo: number, prev: Uint8Array): Uint8Array {
    const headerBody = new CborArray([
        new CborUInt(BigInt(blockNo)), new CborUInt(BigInt(slot)), new CborBytes(prev),
        new CborBytes(new Uint8Array(32).fill(7)), new CborBytes(new Uint8Array(32).fill(8)),
        new CborArray([new CborBytes(new Uint8Array(32).fill(9)), new CborBytes(new Uint8Array(80).fill(10))]),
    ]);
    const header = new CborArray([headerBody, new CborBytes(new Uint8Array(0))]);
    return Uint8Array.from(Cbor.encode(new CborArray([new CborUInt(6n), new CborArray([header, new CborArray([])])])));
}

function chainOf(slots: number[], startBlockNo: number, prev0: Uint8Array, immutable: boolean): BlockRecord[] {
    const out: BlockRecord[] = [];
    let prev = prev0;
    slots.forEach((slot, i) => {
        const bytes = blockBytes(slot, startBlockNo + i, prev);
        const hash = H(0x20 + i);
        out.push({ slot, hash, bytes, headerOffset: 0, headerSize: 0, immutable });
        prev = hash;
    });
    return out;
}

function fakeBlockStore(imm: BlockRecord[], vol: BlockRecord[]): BlockStore {
    const all = [...imm, ...vol];
    return {
        chunks: {
            async *iterate(from: number, to?: number) {
                for (const b of imm) if (b.slot >= from && (to === undefined || b.slot <= to)) yield b;
            },
        },
        async immutableTip() { return imm.length ? { slot: imm[imm.length - 1]!.slot, hash: imm[imm.length - 1]!.hash } : null; },
        async byHash(h: Uint8Array) { return all.find((b) => Buffer.from(b.hash).equals(Buffer.from(h))); },
        // tip-first, as the real volatile chain is
        volatileChain(tipHash: Uint8Array) { const i = vol.findIndex((b) => Buffer.from(b.hash).equals(Buffer.from(tipHash))); return i < 0 ? [...vol].reverse() : vol.slice(0, i + 1).reverse(); },
    } as unknown as BlockStore;
}

const point = (b: { slot: number; hash: Uint8Array }) => new ChainPoint({ blockHeader: { slotNumber: BigInt(b.slot), hash: b.hash } });

describe("LocalBlockSource", () => {
    test("serves whole blocks in order: #6.24 wrapped bytes, immutable read-ahead, volatile re-read", async () => {
        const imm = chainOf([10, 20, 30], 5, H(1), true);
        const vol = chainOf([40, 50], 8, imm[2]!.hash, false);
        const relay = new ChunkRelayChainStore(fakeBlockStore(imm, vol));
        relay.setTip(vol[1]!.hash);
        const src = new LocalBlockSource(relay);

        let calls = 0;
        const getNextBlocks = relay.getNextBlocks.bind(relay);
        relay.getNextBlocks = (after, max) => { calls++; return getNextBlocks(after, max); };

        const got: Uint8Array[] = [];
        let cursor: ChainPoint = ChainPoint.origin;
        for (let i = 0; i < 5; i++) {
            const h = await src.getNextHeader(cursor);
            expect(h).toBeDefined();
            expect((h!.data as CborTag).tag).toBe(24n);
            const bytes = (h!.data as CborTag).data as CborBytes;
            got.push(Uint8Array.from(bytes.bytes));
            cursor = h!.point;
        }
        expect(got).toEqual([...imm, ...vol].map((b) => b.bytes));
        // one read-ahead call covers the three immutable blocks; the two volatile ones are re-read
        expect(calls).toBe(3);
        expect(await src.getNextHeader(cursor)).toBeUndefined();
    });

    test("a cursor that no longer matches the buffered next block refetches the window", async () => {
        const imm = chainOf([10, 20, 30], 5, H(1), true);
        const relay = new ChunkRelayChainStore(fakeBlockStore(imm, []));
        relay.setTip(imm[2]!.hash);
        const src = new LocalBlockSource(relay);
        const first = await src.getNextHeader(ChainPoint.origin);
        expect(first!.point.blockHeader!.slotNumber).toBe(10n);
        // asking after a point whose hash is not the buffered block's prev hash
        const offChain = new ChainPoint({ blockHeader: { slotNumber: 12n, hash: H(0xee) } });
        const next = await src.getNextHeader(offChain);
        expect(next!.point.blockHeader!.slotNumber).toBe(20n);
    });
});
