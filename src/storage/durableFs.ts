/**
 * Durable metadata helpers: temp-file + fsync + rename, and directory fsync so a new or removed
 * file cannot vanish/reorder after power loss (audit slice 6 R7).
 */
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";

export async function syncDir(dir: string): Promise<void> {
    if (process.platform === "win32") return;
    try {
        const fh = await open(dir, "r");
        try { await fh.sync(); } finally { await fh.close(); }
    } catch { /* filesystems without directory fsync */ }
}

export function syncDirSync(dir: string): void {
    if (process.platform === "win32") return;
    let fd: number | undefined;
    try {
        fd = openSync(dir, "r");
        fsyncSync(fd);
    } catch { /* filesystems without directory fsync */ }
    finally { if (fd !== undefined) closeSync(fd); }
}

export async function writeFileAtomic(path: string, bytes: Uint8Array, sync = true): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    const fh = await open(tmp, "w");
    try {
        let off = 0;
        while (off < bytes.length) {
            const n = (await fh.write(bytes, off, bytes.length - off)).bytesWritten;
            if (!(n > 0)) throw new Error(`writeFileAtomic: short write (${off}/${bytes.length} bytes)`);
            off += n;
        }
        if (sync) await fh.sync();
    } finally {
        await fh.close();
    }
    await rename(tmp, path);
    if (sync) await syncDir(dirname(path));
}

export function writeFileAtomicSync(path: string, data: string | Uint8Array, sync = true): void {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    const fd = openSync(tmp, "w");
    try {
        writeFileSync(fd, data);
        if (sync) fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
    renameSync(tmp, path);
    if (sync) syncDirSync(dirname(path));
}

export async function syncFile(path: string): Promise<void> {
    const fh = await open(path, "r+");
    try { await fh.sync(); } finally { await fh.close(); }
}

export async function truncateSynced(path: string, length: number, sync = true): Promise<void> {
    const fh = await open(path, "r+");
    try {
        await fh.truncate(length);
        if (sync) await fh.sync();
    } finally {
        await fh.close();
    }
}

export async function unlinkIfExists(path: string): Promise<void> {
    try {
        await unlink(path);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
}
