import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChunkStore } from "./chunkStore";
import { persistSelectedTipTo, flushSelectedTip, setSelectedTipHash } from "./blockReads";
import { seedImmutableDir } from "./seed";
import { writeFileAtomic, writeFileAtomicSync } from "./durableFs";

const roots: string[] = [];
function scratch(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    roots.push(d);
    return d;
}
afterAll(async () => {
    persistSelectedTipTo(null);
    setSelectedTipHash(null);
    for (const d of roots) await rm(d, { recursive: true, force: true });
});

const hashes = (s: string) => createHash("sha256").update(s).digest("hex");

describe("durable metadata writes (R7/R12)", () => {
    test("atomic file writes fsync via temp+rename and leave no temp behind", async () => {
        const dir = scratch("durable-");
        const p = join(dir, "gerolamo", "meta.bin");
        await writeFileAtomic(p, new TextEncoder().encode("hello"), false);
        expect(readFileSync(p)).toEqual(Buffer.from("hello"));
        expect(existsSync(p + ".tmp")).toBe(false);
        writeFileAtomicSync(p, "world", false);
        expect(readFileSync(p, "utf8")).toBe("world");
        expect(existsSync(p + ".tmp")).toBe(false);
    });

    test("selected tip is persisted immediately by flushSelectedTip", () => {
        const dir = scratch("selected-tip-");
        const p = join(dir, "gerolamo", "selected-tip.hex");
        const hash = new Uint8Array(32).fill(0xab);
        persistSelectedTipTo(p);
        setSelectedTipHash(hash);
        flushSelectedTip();
        expect(existsSync(p)).toBe(true);
        expect(readFileSync(p, "utf8")).toBe("ab".repeat(32));
        expect(existsSync(p + ".tmp")).toBe(false);
        persistSelectedTipTo(null);
        setSelectedTipHash(null);
    });
});

describe("chunk metadata durability and prune ordering (R7/R9)", () => {
    const block = (slot: number) => ({ slot, hash: new Uint8Array(32).fill(slot + 1), bytes: new Uint8Array([0x82, 0x07, 0x82, 0x81, 0x01, 0x81, 0x02]), isEbb: false });

    test("startChunk/truncateAfter rewrite the primary atomically without temp files", async () => {
        const dir = scratch("chunk-meta-");
        const hashIndexPath = join(dir, "gerolamo", "hash-index.bin");
        const store = await ChunkStore.open(join(dir, "immutable"), { chunkSlots: 10, hashIndexPath, syncPolicy: "none" });
        await store.append(block(1));
        await store.append(block(2));
        expect(existsSync(join(dir, "immutable", "00000.primary" + ".tmp"))).toBe(false);
        await store.truncateAfter(1);
        expect((await store.verifyChunk(0)).errors).toEqual([]);
        expect((await store.tip())!.slot).toBe(1);
        const files = await readdir(join(dir, "immutable"));
        expect(files.filter((f) => f.endsWith(".tmp"))).toEqual([]);
        await store.close();
    });

    test("pruneBefore rebuilds the hash index for kept chunks and drops old block lookups", async () => {
        const dir = scratch("chunk-prune-");
        const hashIndexPath = join(dir, "gerolamo", "hash-index.bin");
        const store = await ChunkStore.open(join(dir, "immutable"), { chunkSlots: 2, hashIndexPath, syncPolicy: "none" });
        const blocks = [block(0), block(1), block(2), block(3)];
        for (const b of blocks) await store.append(b);
        await store.openHashIndex();
        const res = await store.pruneBefore(2);
        expect(res.chunks).toBe(1);
        expect(existsSync(join(dir, "immutable", "00000.chunk"))).toBe(false);
        expect(await store.blockByHash(blocks[0]!.hash)).toBeNull();
        expect((await store.blockByHash(blocks[2]!.hash))!.slot).toBe(2);
        const again = await ChunkStore.open(join(dir, "immutable"), { chunkSlots: 2, hashIndexPath, syncPolicy: "none" });
        expect(again.chunks()).toEqual([1]);
        expect((await again.blockByHash(blocks[3]!.hash))!.slot).toBe(3);
        await again.close();
    });

    test("scan ignores a chunk with a missing index file", async () => {
        const dir = scratch("chunk-incomplete-");
        const imm = join(dir, "immutable");
        mkdirSync(imm, { recursive: true });
        writeFileSync(join(imm, "00000.chunk"), new Uint8Array([0x82, 0x07]));
        const store = await ChunkStore.open(imm, { chunkSlots: 2, hashIndexPath: false, readOnly: true });
        expect([...store.chunks()]).toEqual([]);
    });
});

describe("Mithril seed digest binding (R11)", () => {
    test("seedImmutableDir rejects a digest mismatch or an uncovered file", async () => {
        const src = scratch("seed-src-");
        const dst = scratch("seed-dst-");
        for (const name of ["00000.chunk", "00000.primary", "00000.secondary"]) writeFileSync(join(src, name), `content-${name}`);
        const digests = new Map(["00000.chunk", "00000.primary", "00000.secondary"].map((n) => [n, hashes(`content-${n}`)]));
        await seedImmutableDir(src, join(dst, "immutable"), digests);
        expect((await readdir(join(dst, "immutable"))).sort()).toEqual(["00000.chunk", "00000.primary", "00000.secondary"]);

        const bad = new Map(digests);
        bad.set("00000.chunk", "0".repeat(64));
        const dst2 = scratch("seed-dst-bad-");
        await expect(seedImmutableDir(src, join(dst2, "immutable"), bad)).rejects.toThrow(/certified digest/);

        const dst3 = scratch("seed-dst-extra-");
        mkdirSync(join(dst3, "immutable"), { recursive: true });
        writeFileSync(join(dst3, "immutable", "00009.chunk"), "stale");
        await expect(seedImmutableDir(src, join(dst3, "immutable"), digests)).rejects.toThrow(/not covered by the certified digests/);
    });
});
