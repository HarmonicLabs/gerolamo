import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireWriterLock } from "./dirLock";
import { ChunkStore } from "./chunkStore";

async function scratch(): Promise<string> { return mkdtemp(join(tmpdir(), "gerolamo-lock-")); }

describe("store writer lock", () => {
    test("takes the lock (our pid) and is reentrant in-process; the last release removes the file", async () => {
        const dir = await scratch();
        try {
            const r1 = await acquireWriterLock(dir);
            expect(await readFile(join(dir, ".writer.lock"), "utf8")).toBe(String(process.pid));
            const r2 = await acquireWriterLock(dir); // same process, refcount++
            await r1();
            expect(existsSync(join(dir, ".writer.lock"))).toBe(true);
            await r2();
            expect(existsSync(join(dir, ".writer.lock"))).toBe(false);
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
    test("refuses a lock held by another live process", async () => {
        const dir = await scratch();
        try {
            await writeFile(join(dir, ".writer.lock"), "1"); // pid 1 is alive and not us
            await expect(acquireWriterLock(dir)).rejects.toThrow(/already open for writing by pid 1/);
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
    test("takes over a stale lock left by a dead pid", async () => {
        const dir = await scratch();
        try {
            await writeFile(join(dir, ".writer.lock"), "999999");
            const r = await acquireWriterLock(dir);
            expect(await readFile(join(dir, ".writer.lock"), "utf8")).toBe(String(process.pid));
            await r();
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
    test("ChunkStore.open is refused on a directory locked by a live foreign writer; readOnly is allowed", async () => {
        const dir = await scratch();
        try {
            await writeFile(join(dir, ".writer.lock"), "1");
            await expect(ChunkStore.open(dir, { chunkSlots: 10, hashIndexPath: false })).rejects.toThrow(/already open for writing/);
            const ro = await ChunkStore.open(dir, { chunkSlots: 10, readOnly: true, hashIndexPath: false });
            expect(ro.chunks().length).toBe(0);
            await ro.close();
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
});
