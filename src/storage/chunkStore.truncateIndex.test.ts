import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChunkStore } from "./chunkStore";

// The hash index is append-only and resumes from maxSlot; after truncateAfter it must be dropped
// so removed blocks do not linger in it and re-promoted slots get indexed again.
describe("truncateAfter and the hash index", () => {
    test("drops the hash index file for a rebuild", async () => {
        const dir = await mkdtemp(join(tmpdir(), "gerolamo-trunc-"));
        try {
            const hashIndexPath = join(dir, "gerolamo", "hash-index.bin");
            await mkdir(join(dir, "gerolamo"), { recursive: true });
            const store = await ChunkStore.open(join(dir, "immutable"), { chunkSlots: 10, hashIndexPath });
            const ix = await store.openHashIndex();
            await ix.add(new Uint8Array(32).fill(1), 3); // first write creates the index file
            expect(existsSync(hashIndexPath)).toBe(true);
            await store.truncateAfter(5);
            expect(existsSync(hashIndexPath)).toBe(false);
            await store.close();
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
});
