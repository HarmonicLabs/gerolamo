/**
 * Seed a block store's immutable directory from another immutable directory (a Mithril download
 * or another node's db): complete chunks are hardlinked (cardano-node never rewrites a complete
 * chunk, so sharing the inode is safe), the open (last) chunk's three files are copied.
 *
 * When the certified Mithril digests are supplied, every file in the destination is re-hashed and
 * bound to its digest, so a file swapped in after download (or left over in the destination)
 * cannot become part of the node's block store (audit slice 6 R11).
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, link, mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chunkFileName } from "./chunkFormat";

async function sha256File(path: string): Promise<string> {
    const hash = createHash("sha256");
    const stream = Bun.file(path).stream();
    for await (const chunk of stream) hash.update(chunk as Uint8Array);
    return hash.digest("hex");
}

export async function seedImmutableDir(src: string, dstImmutable: string, digests?: Map<string, string>): Promise<{ chunks: number; linked: number; copied: number; skipped: number; last: number | null }> {
    await mkdir(dstImmutable, { recursive: true });
    if (resolve(src) === resolve(dstImmutable)) {
        const n = (await readdir(src)).filter((f) => /^\d{5}\.chunk$/.test(f)).length;
        if (digests) await verifySeeded(dstImmutable, digests);
        return { chunks: n, linked: 0, copied: 0, skipped: n * 3, last: null };
    }
    const nos = (await readdir(src)).filter((f) => /^\d{5}\.chunk$/.test(f)).map((f) => Number(f.slice(0, 5))).sort((a, b) => a - b);
    const last = nos[nos.length - 1] ?? null;
    let linked = 0, copied = 0, skipped = 0;
    for (const n of nos) {
        for (const ext of ["chunk", "primary", "secondary"] as const) {
            const name = chunkFileName(n, ext);
            const from = join(src, name), to = join(dstImmutable, name);
            if (existsSync(to)) { skipped++; continue; }
            if (!existsSync(from)) continue;
            if (n === last) { await copyFile(from, to); copied++; } else {
                try { await link(from, to); linked++; } catch { await copyFile(from, to); copied++; } // cross-device: copy
            }
        }
    }
    if (digests) await verifySeeded(dstImmutable, digests);
    return { chunks: nos.length, linked, copied, skipped, last };
}

/** Hash every immutable file present in the destination and compare it with its certified digest. */
async function verifySeeded(dstImmutable: string, digests: Map<string, string>): Promise<void> {
    const files = (await readdir(dstImmutable)).filter((n) => /^\d{5}\.(chunk|primary|secondary)$/.test(n));
    for (const name of files) {
        const want = digests.get(name);
        if (want === undefined) throw new Error(`seeded immutable file ${name} is not covered by the certified digests`);
        const got = await sha256File(join(dstImmutable, name));
        if (got !== want.toLowerCase()) throw new Error(`seeded immutable file ${name} does not match its certified digest (${got.slice(0, 16)}… vs ${want.slice(0, 16)}…)`);
    }
}
