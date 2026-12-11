/**
 * BlockFetch range sizing (sync plan §4.2): large ranges while far behind the
 * tip, single blocks at the tip. Pure so it can be unit-tested.
 */

/** Clamp the configured maximum range to 1..256 (default 128). */
export function clampMaxRangeBlocks(configured: unknown, fallback = 128): number {
    const n = Number(configured ?? fallback);
    return Number.isFinite(n) && n >= 1 ? Math.min(256, Math.trunc(n)) : fallback;
}

/**
 * Target range size for a header at `slot` from a peer whose tip is `tipSlot`.
 * Byron: one block per 20 s slot. Shelley+: about one block per 20 slots (f = 0.05).
 */
export function rangeSizeFor(tipSlot: bigint, slot: bigint, isByron: boolean, maxRangeBlocks: number): number {
    const max = Math.max(1, maxRangeBlocks);
    const slotsBehind = tipSlot > slot ? Number(tipSlot - slot) : 0;
    const blocksBehind = isByron ? slotsBehind : Math.floor(slotsBehind / 20);
    if (blocksBehind >= 4096) return max;
    if (blocksBehind >= 512) return Math.min(max, 64);
    if (blocksBehind >= 64) return Math.min(max, 16);
    if (blocksBehind >= 8) return Math.min(max, 4);
    return 1;
}

/**
 * Whether a throttled header stream may still hand its partial range buffer to BlockFetch.
 *
 * The tail normally waits while we throttle the stream ("the tail fills as soon as room opens"),
 * but that assumes something is in flight to open the room. With a small security parameter the
 * resume threshold can sit above an empty scheduler forever: at k=10, headerLookahead 10 and a
 * 128-block target, 49 pending headers keep the stream paused while no range ever reaches
 * BlockFetch - the node stays connected and adopts nothing (report issue 3, k=10 devnet). Flush the
 * partial tail when nothing is in flight, queued or awaiting apply; the optimization stays for
 * every case where the scheduler can still drain.
 */
export function mayFlushThrottledPartial(
    target: number,
    throttling: boolean,
    scheduler: { inFlight: number; queued: number; awaitingApply: number } | null,
): boolean {
    if (target < 16 || !throttling) return false;
    return scheduler === null || (scheduler.inFlight === 0 && scheduler.queued === 0 && scheduler.awaitingApply === 0);
}
