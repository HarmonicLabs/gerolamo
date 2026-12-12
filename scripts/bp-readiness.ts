#!/usr/bin/env bun
/**
 * BP readiness probe for the Gerolamo mainnet producer (dry-run) on .180.
 *
 *   bun scripts/bp-readiness.ts [--url http://192.168.1.180:3030] [--min-hot 1] [--require-store-healthy]
 *
 * Exit 0 = READY, 1 = NOT READY (prints every failure). The tip is not required to advance in the
 * window (a healthy tip can be quiet for a slot); the store check fails on new write failures or a
 * growing volatile store, which is how the torn chunk tail showed up.
 */
const argv = process.argv.slice(2);
const opt = (n: string): string | undefined => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const url = opt("url") ?? "http://192.168.1.180:3030";
const minHot = Number(opt("min-hot") ?? 1);
const requireStore = argv.includes("--require-store-healthy");

const get = async (): Promise<any> => {
    const r = await fetch(`${url}/metrics`);
    if (!r.ok) throw new Error(`GET /metrics -> ${r.status}`);
    return r.json();
};

const a = await get();
await new Promise((r) => setTimeout(r, 15_000));
const b = await get();

const fails: string[] = [];
if (a.network !== "mainnet") fails.push(`network is ${a.network}`);
if (a.sync?.halted) fails.push(`sync halted: ${a.sync.halted}`);
if ((a.peers?.hot ?? 0) < minHot) fails.push(`hot peers ${a.peers?.hot ?? 0} < ${minHot}`);
if (b.nonceStartCheck?.status !== "ok") fails.push(`nonceStartCheck ${b.nonceStartCheck?.status ?? "missing"}`);
if (!b.producer) fails.push("producer stats missing");

if (requireStore) {
    const fa = Number(a.blockStore?.mirrorFailures ?? 0), fb = Number(b.blockStore?.mirrorFailures ?? 0);
    if (fb > 0) fails.push(`block store write failures since start: mirrorFailures ${fb}`);
    else if (fb > fa) fails.push(`block store writes failing: mirrorFailures ${fa} -> ${fb}`);
    const va = Number(a.blockStore?.volatileBlocks ?? 0), vb = Number(b.blockStore?.volatileBlocks ?? 0);
    if (vb > va + 50) fails.push(`volatile store growing: ${va} -> ${vb}`);
}

console.log(JSON.stringify({
    url,
    tipA: String(a.tipSlot), tipB: String(b.tipSlot),
    epoch: b.epoch, hot: a.peers?.hot ?? 0, halted: a.sync?.halted ?? null,
    nonceCheck: b.nonceStartCheck?.status ?? null,
    producer: { dryRun: b.producer?.dryRun, scheduledEpochs: b.producer?.scheduledEpochs, leaderSlotsKnown: b.producer?.leaderSlotsKnown },
    store: b.blockStore ? { mirrorFailures: b.blockStore.mirrorFailures, volatileBlocks: b.blockStore.volatileBlocks, immutableSlot: b.blockStore.immutableSlot } : null,
    fails,
}, null, 1));
if (fails.length) { console.error(`NOT READY: ${fails.join("; ")}`); process.exit(1); }
console.log("READY");
