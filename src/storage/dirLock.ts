import { open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";

/**
 * Cross-process writer lock for a store directory (`.writer.lock` holding the owner PID).
 * A second Gerolamo process opening the same directory for writing is refused; the same process
 * may open it again (reentrant, refcounted - tests reopen stores in-process). Read-only opens do
 * not take the lock. A lock left by a dead PID is taken over.
 */
const held = new Map<string, number>();

function pidAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e: any) {
        return e?.code === "EPERM";
    }
}

export async function acquireWriterLock(dir: string, file = ".writer.lock"): Promise<() => Promise<void>> {
    const path = join(dir, file);
    const mine = held.get(path) ?? 0;
    if (mine > 0) {
        held.set(path, mine + 1);
        return releaseOnce(path);
    }
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const fh = await open(path, "wx");
            await fh.writeFile(String(process.pid));
            await fh.close();
            held.set(path, 1);
            process.once("exit", () => { try { require("node:fs").unlinkSync(path); } catch { /* */ } });
            return releaseOnce(path);
        } catch (e: any) {
            if (e?.code !== "EEXIST") throw e;
            const owner = Number((await readFile(path, "utf8").catch(() => "")).trim());
            if (Number.isInteger(owner) && owner > 0 && owner !== process.pid && pidAlive(owner)) {
                throw new Error(`store ${dir} is already open for writing by pid ${owner} (lock ${path})`);
            }
            // stale (dead PID, empty or garbage): remove and retry
            await unlink(path).catch(() => {});
        }
    }
    throw new Error(`store ${dir}: could not take the writer lock ${path}`);
}

function releaseOnce(path: string): () => Promise<void> {
    return async () => {
        const n = held.get(path) ?? 0;
        if (n <= 1) {
            held.delete(path);
            await unlink(path).catch(() => {});
        } else {
            held.set(path, n - 1);
        }
    };
}
