import { describe, expect, test } from "bun:test";
import { ChunkStore } from "./chunkStore";
import { SECONDARY_ENTRY_SIZE, encodePrimary, encodeSecondaryEntry, type SecondaryEntry } from "./chunkFormat";

// Torn-tail fixtures for parseIndex: the 2026-12-11 mainnet incident left one zero-length entry,
// one duplicate and one orphan at chunk 9483's tail; the last of them became the tip.
const CHUNK_SLOTS = 10;
const CHUNK_NO = 0;
const hash = (b: number) => Uint8Array.from({ length: 32 }, (_, i) => (b + i) & 0xff);
const mk = (slot: number, blockOffset: number, h: number): Omit<SecondaryEntry, "isEbb"> => ({
    blockOffset, headerOffset: 3, headerSize: 8, crc: 0, headerHash: hash(h), slotOrEbb: slot,
});
/** primary offsets: one per relative slot (chunkSlots + 1), filled slots point at the secondary entry. */
function priOf(slots: number[]): Uint8Array {
    const offsets = new Array(CHUNK_SLOTS + 1).fill(0);
    let prev = 0;
    for (const rel of slots) {
        for (let k = prev + 1; k <= rel; k++) offsets[k] = (slots.indexOf(rel)) * SECONDARY_ENTRY_SIZE;
        prev = rel;
    }
    for (let k = prev + 1; k <= CHUNK_SLOTS; k++) offsets[k] = slots.length * SECONDARY_ENTRY_SIZE;
    // offsets[0] = 0; offsets[rel] = start of the block at that relative slot (filledRelativeSlots)
    return encodePrimary(offsets);
}
function secOf(entries: Omit<SecondaryEntry, "isEbb">[]): Uint8Array {
    const out = new Uint8Array(entries.length * SECONDARY_ENTRY_SIZE);
    entries.forEach((e, i) => out.set(encodeSecondaryEntry(e), i * SECONDARY_ENTRY_SIZE));
    return out;
}
describe("ChunkStore.parseIndex torn tail", () => {
    test("a clean index keeps every entry", () => {
        const es = [mk(1, 0, 1), mk(2, 20, 2), mk(3, 40, 3)];
        const idx = ChunkStore.parseIndex(CHUNK_NO, priOf([1, 2, 3]), secOf(es), 60);
        expect(idx.entries.length).toBe(3);
        expect(idx.entries.map((e) => e.slotOrEbb)).toEqual([1, 2, 3]);
    });
    test("a zero-length tail entry is dropped (and nothing after it is kept)", () => {
        const es = [mk(1, 0, 1), mk(2, 20, 2), mk(3, 40, 3)];
        const idx = ChunkStore.parseIndex(CHUNK_NO, priOf([1, 2, 3]), secOf(es), 40); // last block starts at the file end
        expect(idx.entries.length).toBe(2);
        expect(idx.entries[1]!.slotOrEbb).toBe(2);
    });
    test("a duplicate/orphan slot at the tail is dropped", () => {
        const es = [mk(1, 0, 1), mk(2, 20, 2), mk(2, 40, 9)]; // orphan reusing slot 2 at its own offset
        const idx = ChunkStore.parseIndex(CHUNK_NO, priOf([1, 2, 3]), secOf(es), 60);
        expect(idx.entries.length).toBe(2);
        expect(idx.entries.map((e) => e.slotOrEbb)).toEqual([1, 2]);
        expect(idx.entries[1]!.headerHash[0]).toBe(2); // the canonical block, not the orphan (hash 9)
    });
    test("an entry with no usable header is dropped", () => {
        const bad = mk(3, 40, 3); bad.headerSize = 0;
        const es = [mk(1, 0, 1), mk(2, 20, 2), bad];
        const idx = ChunkStore.parseIndex(CHUNK_NO, priOf([1, 2, 3]), secOf(es), 60);
        expect(idx.entries.length).toBe(2);
    });
});
