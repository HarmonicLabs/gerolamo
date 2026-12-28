import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LmdbEnv } from "./lmdb";

function rssKiB(): number {
    const line = readFileSync("/proc/self/status", "utf8").split("\n").find((l) => l.startsWith("VmRSS:"));
    return Number(line?.split(/\s+/)[1]);
}

describe("LmdbEnv.dropCache", () => {
    test("drops mapped data.mdb pages and reads stay valid", async () => {
        const dir = mkdtempSync(join(realpathSync(tmpdir()), "lmdb-drop-"));
        const env = LmdbEnv.open(dir, { mapSize: 256 * 1024 * 1024 });
        const n = 4096;
        const value = new Uint8Array(4096).fill(7);
        const key = (i: number) => new Uint8Array(new Uint32Array([i]).buffer);
        await env.write((t) => { for (let i = 0; i < n; i++) t.put("x", key(i), value); });
        let found = 0;
        env.read((t) => { for (let i = 0; i < n; i++) if (t.get("x", key(i))?.length === 4096) found++; });
        expect(found).toBe(n);
        Bun.gc(true);
        const before = rssKiB();
        env.dropCache();
        const after = rssKiB();
        if (process.platform === "linux") expect(after).toBeLessThan(before - 1024);
        expect(env.read((t) => t.get("x", key(0))?.length)).toBe(4096);
        env.close();
        rmSync(dir, { recursive: true, force: true });
    });
});
