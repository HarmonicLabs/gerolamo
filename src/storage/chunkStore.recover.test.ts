import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChunkStore } from "./chunkStore";

// recoverTail must not "repair" an unreadable primary by truncating the chunk to zero bytes:
// that destroyed every block of the last chunk in the audit (slice 6). It refuses to open instead.
describe("recoverTail with an unreadable primary", () => {
    test("refuses to open and leaves the chunk file intact", async () => {
        const dir = await mkdtemp(join(tmpdir(), "gerolamo-recover-"));
        try {
            const chunk = new Uint8Array(64).fill(0xab);
            await writeFile(join(dir, "00000.chunk"), chunk);
            await writeFile(join(dir, "00000.secondary"), new Uint8Array(56).fill(0));
            await writeFile(join(dir, "00000.primary"), new Uint8Array([1, 2, 3])); // undecodable
            await expect(ChunkStore.open(dir, { chunkSlots: 10, hashIndexPath: false })).rejects.toThrow(/unreadable primary index/);
            expect((await readFile(join(dir, "00000.chunk"))).length).toBe(64);
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
    test("a zero-byte primary (a freshly started chunk) is still repaired normally", async () => {
        const dir = await mkdtemp(join(tmpdir(), "gerolamo-recover-"));
        try {
            await writeFile(join(dir, "00000.chunk"), new Uint8Array(0));
            await writeFile(join(dir, "00000.secondary"), new Uint8Array(0));
            await writeFile(join(dir, "00000.primary"), new Uint8Array(0));
            const s = await ChunkStore.open(dir, { chunkSlots: 10, hashIndexPath: false });
            expect(await s.tip()).toBeNull();
            await s.close();
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
});
