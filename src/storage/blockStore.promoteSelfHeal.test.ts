import { afterAll, expect, test } from "bun:test";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlockStore } from "./blockStore";
import { encodeSecondaryEntry, locateHeader } from "./chunkFormat";

const K = 50; // chunkSlots = 500, all blocks below live in chunk 0
const tmp: string[] = [];
afterAll(async () => { for (const d of tmp) await rm(d, { recursive: true, force: true }); });

const hash = (n: number) => new Uint8Array(32).fill(n);

function uint(n: number): number[] {
    if (n < 24) return [n];
    if (n < 256) return [0x18, n];
    if (n < 65536) return [0x19, n >> 8, n & 0xff];
    return [0x1a, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

// [7, [header, 0x80]] with header = [[blockNo, slot, prevHash | null, 0x80], 0x40].
function diskBlock(slot: number, blockNo: number, prevHash: Uint8Array | null): Uint8Array {
    const prev = prevHash ? [0x58, 0x20, ...prevHash] : [0xf6];
    const header = [0x82, 0x84, ...uint(blockNo), ...uint(slot), ...prev, 0x80, 0x40];
    return Uint8Array.from([0x82, 0x07, 0x82, ...header, 0x80]);
}

test("promote trims a torn append tail and retries once", async () => {
    const dir = await mkdtemp(join(tmpdir(), "promote-repair-")); tmp.push(dir);
    const store = await BlockStore.open(dir, { k: K });
    const base = diskBlock(10, 1, null);
    await store.chunks.append({ slot: 10, hash: hash(1), bytes: base });
    const blocks = [11, 12, 13].map((slot, i) => diskBlock(slot, i + 2, i === 0 ? hash(1) : hash(i + 1)));
    for (let i = 0; i < blocks.length; i++) await store.put(blocks[i]!, hash(i + 2));
    const tipHash = hash(4); // slot 13

    const torn = diskBlock(12, 5, hash(3)); // chunk bytes + secondary written, primary never advanced
    const realAppendMany = store.chunks.appendMany.bind(store.chunks);
    let calls = 0;
    (store.chunks as any).appendMany = async (batch: unknown) => {
        if (++calls === 1) {
            const h = locateHeader(torn);
            await appendFile(join(dir, "immutable", "00000.chunk"), torn);
            await appendFile(join(dir, "immutable", "00000.secondary"), encodeSecondaryEntry({
                blockOffset: base.length, headerOffset: h.headerOffset, headerSize: h.headerSize,
                crc: 0, headerHash: hash(9), slotOrEbb: 12,
            }));
            throw new Error("simulated primary write failure");
        }
        return realAppendMany(batch as Parameters<typeof store.chunks.appendMany>[0]);
    };

    const r = await store.promote(tipHash, 1);
    expect(calls).toBe(2);
    expect(r.promoted).toBe(2);
    expect(r.immutableSlot).toBe(12);
    expect((await store.immutableTip())!.slot).toBe(12);
    expect(await store.chunks.blockAt(12)).not.toBeNull();
    expect(store.volatile.has(tipHash)).toBe(true);
    const chunkBytes = await Bun.file(join(dir, "immutable", "00000.chunk")).bytes();
    expect(chunkBytes.length).toBe(base.length + blocks[0]!.length + blocks[1]!.length);
});
