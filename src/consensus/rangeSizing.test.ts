import { describe, expect, test } from "bun:test";
import { clampMaxRangeBlocks, mayFlushThrottledPartial, rangeSizeFor } from "./rangeSizing";

describe("rangeSizeFor", () => {
    test("far behind the tip uses the configured maximum", () => {
        expect(rangeSizeFor(10_000_000n, 0n, false, 128)).toBe(128);
        expect(rangeSizeFor(100_000n, 0n, true, 128)).toBe(128); // Byron: 1 block per slot
    });
    test("shrinks as the applier approaches the tip", () => {
        // Shelley: ~20 slots per block
        expect(rangeSizeFor(20n * 1000n, 0n, false, 128)).toBe(64);
        expect(rangeSizeFor(20n * 100n, 0n, false, 128)).toBe(16);
        expect(rangeSizeFor(20n * 10n, 0n, false, 128)).toBe(4);
        expect(rangeSizeFor(20n * 3n, 0n, false, 128)).toBe(1);
        expect(rangeSizeFor(5n, 5n, false, 128)).toBe(1);
        expect(rangeSizeFor(0n, 5n, false, 128)).toBe(1); // header beyond the reported tip
    });
    test("Byron distance counts slots as blocks", () => {
        expect(rangeSizeFor(1000n, 0n, true, 128)).toBe(64);
        expect(rangeSizeFor(1000n, 0n, false, 128)).toBe(4);
    });
    test("never exceeds the maximum", () => {
        expect(rangeSizeFor(10_000_000n, 0n, false, 16)).toBe(16);
        expect(rangeSizeFor(20n * 1000n, 0n, false, 8)).toBe(8);
    });
});

describe("clampMaxRangeBlocks", () => {
    test("defaults to 128 and clamps to 1..256", () => {
        expect(clampMaxRangeBlocks(undefined)).toBe(128);
        expect(clampMaxRangeBlocks("nope")).toBe(128);
        expect(clampMaxRangeBlocks(0)).toBe(128);
        expect(clampMaxRangeBlocks(1000)).toBe(256);
        expect(clampMaxRangeBlocks(64.7)).toBe(64);
    });
});

describe("mayFlushThrottledPartial (report issue 3: k=10 sync stall)", () => {
    test("an empty scheduler must flush the partial tail while the stream is throttled", () => {
        // k=10: target 128, 49 pending headers, nothing in flight - the deadlock case
        expect(mayFlushThrottledPartial(128, true, { inFlight: 0, queued: 0, awaitingApply: 0 })).toBe(true);
        expect(mayFlushThrottledPartial(128, true, null)).toBe(true);
    });
    test("the existing optimization stays while the scheduler can still drain", () => {
        expect(mayFlushThrottledPartial(128, true, { inFlight: 1, queued: 0, awaitingApply: 0 })).toBe(false);
        expect(mayFlushThrottledPartial(128, true, { inFlight: 0, queued: 2, awaitingApply: 0 })).toBe(false);
        expect(mayFlushThrottledPartial(128, true, { inFlight: 0, queued: 0, awaitingApply: 1 })).toBe(false);
    });
    test("small targets and an unthrottled stream never take this path", () => {
        expect(mayFlushThrottledPartial(8, true, { inFlight: 0, queued: 0, awaitingApply: 0 })).toBe(false);
        expect(mayFlushThrottledPartial(128, false, { inFlight: 0, queued: 0, awaitingApply: 0 })).toBe(false);
    });
});
