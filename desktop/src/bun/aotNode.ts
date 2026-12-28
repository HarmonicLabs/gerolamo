import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { androidRoot, resolveRepoRoot } from "./paths";

export type AotInstall = { binary: string; configRoot: string };

/**
 * The AOT node binary resolves its bundled network config relatively
 * (`./src/config/<network>/config.json`), so a packaged app must run it with a
 * cwd that contains that tree. Keep the binary and the config root together.
 */
function configRootAt(dir: string, network: string): string | null {
    const packaged = join(dir, "config-root");
    if (existsSync(join(packaged, "src", "config", network, "config.json"))) return packaged;
    if (existsSync(join(dir, "src", "config", network, "config.json"))) return dir;
    return null;
}

function findAot(dir: string, network: string): AotInstall | null {
    for (const binary of [join(dir, "bin", "gerolamo-aot"), join(dir, "gerolamo-aot")]) {
        if (!existsSync(binary)) continue;
        const configRoot = configRootAt(dir, network);
        if (configRoot) return { binary, configRoot };
    }
    return null;
}

/**
 * Locate a bundled AOT Gerolamo node, else a dev build at <repo>/dist/gerolamo-aot.
 * Returns null when only the JIT source path is available.
 */
export function resolveAotInstall(network: string): AotInstall | null {
    const android = androidRoot();
    if (android) {
        if (configRootAt(android, network)) return { binary: process.execPath, configRoot: android };
        return null;
    }
    let dir = import.meta.dir;
    for (let i = 0; i < 10; i++) {
        const found = findAot(dir, network);
        if (found) return found;
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    try {
        const repo = resolveRepoRoot();
        const binary = join(repo, "dist", "gerolamo-aot");
        if (existsSync(binary) && existsSync(join(repo, "src", "config", network, "config.json"))) return { binary, configRoot: repo };
    } catch {
        /* no repo checkout (packaged app) */
    }
    return null;
}
